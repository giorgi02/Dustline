import './style.css'
import {
  Decoder,
  join,
  input,
  vote,
  scale,
  type Input,
  type Body,
  type Gun,
  type Snapshot,
  type Vec,
} from './protocol.ts'
import { keep, predict, slashes, usable, setMap, maps, R } from './physics.ts'
import { View } from './render.ts'
import { loadArmory, loadCharacters } from './models.ts'
import { half, seats, sides } from './teams.ts'
import { setupPreview } from './preview.ts'
import { Sound, cues, voice } from './audio.ts'
import { $, text, prefs, options, hud, feedback, gain } from './ui.ts'

const canvas = $('arena') as HTMLCanvasElement,
  nick = $('nick') as HTMLInputElement,
  sound = new Sound()
const play = $('play') as HTMLButtonElement
play.disabled = true
Promise.all([loadArmory(), loadCharacters()])
  .then(() => {
    play.disabled = false
    setupPreview()
  })
  .catch((error) => {
    console.error(error)
    text('error', 'Could not load game models · Refresh to retry')
  })
let view: View | undefined,
  ws: WebSocket | undefined,
  id = -1,
  state: Snapshot | undefined
let body: Body,
  gun: Gun,
  seq = 0,
  life = -1,
  flags = 0,
  pulses = 0,
  tab = false,
  requested = 0,
  // Weapons by when they were last held. Q returns to the first other one.
  recent = [0, 1],
  yaw = 0,
  pitch = 0
let lastTick = 0,
  received = 0,
  at = 0,
  prev = 0,
  connected = false,
  moving = false
let down = 0,
  up = 0,
  snaps = 0,
  frames = 0,
  errors = 0,
  totalError = 0,
  maxFrame = 0,
  lastStats = 0
const pending: Input[] = [],
  history: Snapshot[] = [],
  offset: Vec = [0, 0, 0],
  cameraOffset: Vec = [0, 0, 0]
const locked = () => document.pointerLockElement === canvas
// Embedded browsers may reject pointer lock. Right-drag still lets the player look around.
let dragLook = false,
  refused = false,
  lockWorked = false
const playing = () => connected && (locked() || dragLook)
const clock = () => performance.now()
const last = () => recent.find((slot) => slot !== gun.slot && usable(gun, slot)) ?? 0
const resize = () => view?.resize(prefs.fov, prefs.quality, prefs.resolution, prefs.effects)
const volume = () => sound.volume(prefs.muted ? 0 : (prefs.master * prefs.sfx) / 10000)
options(() => {
  volume()
  resize()
})
window.addEventListener('resize', resize)
nick.value = localStorage.getItem('dustline.nick') || ''
$('random').onclick = () => {
  nick.value =
    ['Viper', 'Ember', 'Kestrel', 'Echo', 'Flint', 'Ghost', 'Nomad', 'Lynx'][
      Math.floor(Math.random() * 8)
    ] + Math.floor(10 + Math.random() * 90)
  nick.focus()
}
// The room is remembered. The team is picked by the player and never preselected.
let teams = localStorage.getItem('dustline.mode') === 'teams',
  team = 0,
  online = new Uint8Array()
function lobby() {
  const [, free = 0, map = 0, arena = 0, ...members] = online
  const total = [free, (members[0] || 0) + (members[1] || 0)]
  for (const [i, n] of total.entries()) text('count-' + i, online.length ? n + ' / ' + seats : '')
  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((button) => {
    button.setAttribute('aria-pressed', String((button.dataset.mode === '1') === teams))
  })
  document.querySelectorAll<HTMLButtonElement>('[data-team]').forEach((button) => {
    const side = Number(button.dataset.team),
      n = members[side - 1] || 0
    button.style.setProperty('--team', sides[side].color)
    button.setAttribute('aria-pressed', String(side === team))
    button.disabled = n >= half
    text('side-' + side, n >= half ? 'Full' : n + ' / ' + half)
  })
  $('teams').hidden = !teams
  text('mode', teams ? 'Team deathmatch' : 'Free-for-all')
  text('count', (online.length ? total[+teams] : '—') + ' / ' + seats)
  text('map', (maps[teams ? arena : map] || maps[0]).name)
}
document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((button) => {
  button.onclick = () => {
    teams = button.dataset.mode === '1'
    localStorage.setItem('dustline.mode', teams ? 'teams' : 'ffa')
    text('error', '')
    lobby()
  }
})
document.querySelectorAll<HTMLButtonElement>('[data-team]').forEach((button) => {
  button.onclick = () => {
    team = Number(button.dataset.team)
    text('error', '')
    lobby()
  }
})
lobby()
async function status() {
  if (ws) return
  try {
    const res = await fetch('/ws/status', { cache: 'no-store', signal: AbortSignal.timeout(2500) })
    const data = new Uint8Array(await res.arrayBuffer())
    if (data[0] !== 128) throw Error()
    text('status', 'Server online')
    $('led').className = 'ok'
    online = data
  } catch {
    text('status', 'Server offline')
    $('led').className = ''
    online = new Uint8Array()
  }
  lobby()
}
void status()
setInterval(status, 3500)
const heldKeys = new Set<string>()
const clear = () => {
  heldKeys.clear()
  flags = pulses = 0
  tab = false
  // Opening the menu must not throw a grenade that is held ready. Another weapon puts it away.
  if (state && gun.prime) requested = last()
}
function menu() {
  $('pause').hidden = !connected || playing()
  $('drag-look').hidden = !dragLook || !refused || locked()
  text('drag-look', lockWorked ? 'Click to capture the mouse' : 'Right-drag to aim')
}
function pause() {
  clear()
  menu()
}
// Held buttons survive a refusal, because the fallback keeps asking on every click.
function deny() {
  refused = true
  menu()
}
function lock() {
  try {
    if (!canvas.requestPointerLock) deny()
    else canvas.requestPointerLock()?.catch(deny)
  } catch {
    deny()
  }
}
function capture() {
  sound.start()
  volume()
  dragLook = true
  refused = false
  pause()
  lock()
}
document.addEventListener('pointerlockchange', () => {
  dragLook = false
  if (locked()) {
    lockWorked = true
    refused = false
    // A click can regain pointer lock mid-play. Keep the shot and any held keys.
    menu()
  } else {
    pause()
  }
})
document.addEventListener('pointerlockerror', deny)
// Ctrl+W and similar browser shortcuts cannot be blocked. Ask before a match is closed by accident.
window.addEventListener('beforeunload', (e) => {
  if (!connected) return
  e.preventDefault()
  e.returnValue = ''
})
canvas.addEventListener('contextmenu', (e) => {
  if (playing()) e.preventDefault()
})
window.addEventListener('blur', () => {
  clear()
  if (locked()) document.exitPointerLock()
})
$('resume').onclick = capture
$('leave').onclick = () => ws?.close()
const keys: Record<string, number> = {
  KeyW: 1,
  KeyS: 2,
  KeyA: 4,
  KeyD: 8,
  Space: 16,
  ControlLeft: 32,
  ControlRight: 32,
  KeyC: 32,
  ShiftLeft: 64,
  ShiftRight: 64,
  KeyR: 256,
}
function key(e: KeyboardEvent) {
  if (!playing()) return
  const pressed = e.type === 'keydown'
  if (e.code === 'Tab') {
    e.preventDefault()
    tab = pressed
  }
  if (e.code === 'Escape' && pressed) {
    dragLook = false
    if (locked()) document.exitPointerLock()
    else pause()
    return
  }
  if (e.code in keys) {
    e.preventDefault()
    const bit = keys[e.code]
    if (pressed) {
      heldKeys.add(e.code)
      flags |= bit
      if (!e.repeat) pulses |= bit
    } else {
      heldKeys.delete(e.code)
      // Releasing one binding must not cancel another held for the same action.
      if (![...heldKeys].some((code) => keys[code] === bit)) flags &= ~bit
    }
  }
  if (/^Digit[1-5]$/.test(e.code)) {
    e.preventDefault()
    const slot = Number(e.code.slice(-1)) - 1
    if (state?.results) {
      // Between rounds the number keys choose the next map.
      if (pressed && !e.repeat && slot < maps.length) send(vote(slot).buffer)
    } else if (pressed && state && usable(gun, slot)) requested = slot
  }
  if (e.code === 'KeyQ') {
    e.preventDefault()
    // A choice still waiting for a cooldown is taken back, as if it had already been drawn.
    if (pressed && !e.repeat && state) requested = requested === gun.slot ? last() : gun.slot
  }
}
window.addEventListener('keydown', key)
window.addEventListener('keyup', key)
window.addEventListener('mousemove', (e) => {
  if (!playing() || (!locked() && !(e.buttons & 2))) return
  const k = prefs.sensitivity * 0.0021
  yaw -= e.movementX * k
  yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw))
  pitch = Math.max(-16200 / scale, Math.min(16200 / scale, pitch - e.movementY * k))
})
window.addEventListener('mousedown', (e) => {
  // Without pointer lock the right button turns the view instead.
  if (e.button === 2 && playing() && locked()) {
    flags |= 512
    pulses |= 512
  }
  if (playing() && e.button === 0 && (locked() || e.target === canvas)) {
    flags |= 128
    pulses |= 128
    // A refusal is often temporary, like Chrome's pause after Esc. Ask again on each click.
    if (!locked()) lock()
  }
})
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) flags &= ~128
  if (e.button === 2) flags &= ~512
})
window.addEventListener(
  'wheel',
  (e) => {
    if (playing()) {
      e.preventDefault()
      // Browsers turn the wheel sideways while Shift, the walk key, is held.
      const turn = e.deltaY || e.deltaX
      if (!turn || !state) return
      const count = R.weapons.length
      do requested = (requested + (turn > 0 ? 1 : count - 1)) % count
      while (!usable(gun, requested))
    }
  },
  { passive: false },
)
function send(b: ArrayBuffer) {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(b)
    up += b.byteLength
  }
}
/** Runs one tick of prediction. Returns false while the local player stands still, waiting for the server. */
function fixed() {
  if (!connected || !state || state.results || !ws || ws.bufferedAmount > 1024 || pending.length >= 40)
    return false
  if (!state.players[id]?.hp) {
    pulses = 0
    return false
  }
  // A thrown grenade leaves the hand empty, which then takes up the last weapon.
  if (!usable(gun, requested)) requested = usable(gun, gun.slot) ? gun.slot : last()
  const cmd = { seq: ++seq >>> 0, flags: flags | pulses, yaw, pitch, weapon: requested }
  send(input(cmd))
  pending.push(cmd)
  const ready = gun.prime
  const action = predict(body, gun, cmd)
  if (!ready && gun.prime) {
    view!.readied = clock()
    sound.play(16)
  }
  if (action === 3) recent = [gun.slot, ...recent.filter((slot) => slot !== gun.slot)]
  pulses = keep(pulses, action, gun, requested)
  if (action) {
    const slash = action === 1 && (gun.slot > 2 ? gun.prime === 2 : slashes(gun.slot, cmd.flags))
    sound.play(action, action === 1 ? voice(gun.slot, slash) : gun.slot, undefined, id)
    if (action === 1 && gun.slot >= 2) view!.strike = { slash, time: clock(), slot: gun.slot }
    else if (action === 1) view!.lastFire = clock()
  }
  return true
}
// The input clock runs even when no animation frame is presented.
const dt = 1000 / R.hz
setInterval(() => {
  const now = clock()
  lastTick = Math.max(lastTick, now - dt * 4)
  while (now - lastTick >= dt) {
    lastTick += dt
    moving = fixed()
  }
}, 4)
function reconcile(s: Snapshot) {
  const me = s.players[id]
  if (!me) return
  // A new round can move to the next map. Collision and scenery change before any replay.
  if (s.map !== state?.map) {
    setMap(s.map)
    view!.map(s.map)
  }
  // Build the next map behind the standings, where the pause goes unseen. Votes can change which one it is.
  if (s.ballot && s.ballot.next !== state?.ballot?.next) view!.prepare(s.ballot.next)
  const reset = life !== me.life || s.results !== state?.results
  const old = body?.p
  if (reset) {
    pending.length = history.length = 0
    offset.fill(0)
    life = me.life
    yaw = me.yaw
    pitch = me.pitch
    requested = me.slot
    recent = me.slot ? [me.slot, 0] : [0, 1]
    pulses = 0
    view!.lastFire = view!.strike.time = -1000
    at = s.tick - 4
  }
  state = s
  // A reload ends with its player or the round. Players out of sight are missing here but may go on.
  for (let i = 0; i < seats; i++)
    if (s.results || s.players[i]?.hp === 0 || !s.scores.some((p) => p.id === i)) sound.hush(i)
  snaps++
  received = clock()
  history.push(s)
  if (history.length > 12) history.shift()
  while (pending.length && (s.ack - pending[0].seq) >>> 0 < 0x80000000) pending.shift()
  // The server freezes everyone during the results but still reports their last velocity.
  body = { p: [...s.p], v: s.results ? [0, 0, 0] : [...s.v], ground: me.ground, duck: me.duck }
  gun = {
    slot: me.slot,
    ammo: [...s.ammo],
    reserve: [...s.reserve],
    delay: s.delay,
    reload: s.reload,
    recoil: s.recoil,
    held: s.held,
    want: s.want,
    prime: s.prime,
  }
  if (me.hp && !s.results) {
    for (const cmd of pending) predict(body, gun, cmd)
    if (!reset) {
      const d = Math.hypot(old[0] - body.p[0], old[1] - body.p[1], old[2] - body.p[2])
      if (d > 0.002) {
        errors++
        totalError += d
      }
      if (d < 0.48)
        for (let j = 0; j < 3; j++)
          offset[j] = Math.min(0.22, Math.max(-0.22, offset[j] + old[j] - body.p[j]))
      else offset.fill(0)
    }
  }
  hud(s, id, gun, tab)
}
function start(name: string, side: number) {
  const socket = (ws = new WebSocket(
    (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws',
  ))
  socket.binaryType = 'arraybuffer'
  const decoder = new Decoder()
  let error = ''
  // A silent server would leave the mouse captured behind the menu.
  const patience = setTimeout(() => {
    error = 'Server not responding · Try again'
    socket.close()
    end()
  }, 6000)
  socket.onopen = () => socket.send(join(name, side))
  socket.onmessage = (event) => {
    if (ws !== socket) return
    const buf = event.data as ArrayBuffer
    down += buf.byteLength
    const packet = decoder.read(buf)
    if (packet.type === 130) {
      new Uint8Array(buf)[0] = 3
      send(buf)
    }
    if (packet.type === 129) {
      clearTimeout(patience)
      id = packet.id
      life = -1
      seq = 0
      clear()
      state = undefined
      connected = true
      $('lobby').hidden = true
      $('hud').hidden = false
      pause()
      localStorage.setItem('dustline.nick', name)
      lastStats = prev = lastTick = clock()
      requestAnimationFrame(frame)
    }
    if (packet.type === 255)
      error =
        packet.reason === 3
          ? sides[side].name + ' are full · Choose the other team'
          : packet.reason === 2
            ? 'Server full · 16 players'
            : 'Choose a different nickname'
    if (packet.type === 131) reconcile(packet)
    if (packet.type === 132 && state) {
      const e = packet
      const cut = e.kind === 7,
        at = cues[e.kind]
      if (e.kind === 8) view!.blast(e.end)
      if (e.victim !== 255 && e.info & 2) sound.hush(e.victim)
      if (e.kind === 12 && e.actor === id) gain(e.info)
      if (at) sound.play(at, 0, e.kind === 12 && e.actor === id ? undefined : e.end)
      else if (cut) sound.play(e.victim === 255 ? 12 : 11, 0, e.end)
      else if (e.kind !== 9 && (e.actor !== id || e.kind >= 4))
        sound.play(e.kind, e.kind === 1 ? voice(e.weapon, !!(e.info & 4)) : e.weapon, e.actor === id ? undefined : e.start, e.actor)
      if (e.kind === 2 || e.kind === 3) view!.reloading[e.actor] = e.kind === 2 ? clock() : -Infinity
      if (e.kind === 1 || cut || e.kind === 9) {
        view!.effect(e, e.actor === id, e.victim === id)
        if (e.actor === id && e.victim !== 255 && e.victim !== id) sound.play(7)
        if (e.victim === id && e.info & 2) sound.play(9)
        if (e.victim === 255 && e.weapon < 2) sound.play(8, 0, e.end)
        feedback(e, state, id, yaw)
      }
    }
  }
  function end(clean = true) {
    clearTimeout(patience)
    // The timeout ends the attempt before the socket reports that it closed.
    if (ws !== socket) return
    ws = undefined
    connected = false
    sound.hush()
    dragLook = false
    if (locked()) document.exitPointerLock()
    $('lobby').hidden = false
    for (const k of ['hud', 'pause', 'board']) $(k).hidden = true
    $('feed').replaceChildren()
    play.disabled = false
    text('error', error || (!clean ? 'Connection lost · Try again' : ''))
    void status()
  }
  socket.onclose = (e) => end(e.wasClean)
}
$('join').onsubmit = (e) => {
  e.preventDefault()
  if (ws || play.disabled) return
  const name = nick.value.trim()
  if (!/^[\p{L}\p{M}\p{N} _.-]{1,16}$/u.test(name)) {
    text('error', 'Use letters, numbers, spaces, dots, _ or -')
    return
  }
  if (teams && !team) {
    text('error', 'Choose a team')
    return
  }
  try {
    view ??= new View(canvas)
    resize()
  } catch (err) {
    text('error', 'WebGL 2 unavailable · Check hardware acceleration')
    console.error(err)
    return
  }
  text('error', '')
  play.disabled = true
  capture()
  start(name, teams ? team : 0)
}
function frame(now: number) {
  if (!connected) return
  requestAnimationFrame(frame)
  const s = state
  if (!s || !view) return
  const delta = Math.max(0, now - prev)
  prev = now
  const elapsed = Math.min(0.1, delta / 1000)
  frames++
  maxFrame = Math.max(maxFrame, delta)
  const target = s.tick - 4 + Math.max(0, now - received) / dt
  at = Math.min(
    s.tick,
    Math.max(target - 2, at + elapsed * 64 + Math.max(-0.12, Math.min(0.12, (target - at) * 0.08))),
  )
  // Render the fraction of a tick since the last fixed step without changing aim.
  const fraction = Math.min(dt, Math.max(0, clock() - lastTick)) / 1000
  for (let k = 0; k < 3; k++) {
    offset[k] *= Math.exp(-elapsed * 25)
    cameraOffset[k] = offset[k] + (moving ? fraction * body.v[k] : 0)
  }
  const lead = moving ? fraction * R.hz : 0
  view.draw(now, elapsed, body, gun, yaw, pitch, life, s.players[id]!.hp, cameraOffset, history, at, id, lead)
  sound.listen(body.p, yaw)
  if (now - lastStats >= 1000) {
    const sec = (now - lastStats) / 1000
    const ping = s.scores.find((p) => p.id === id)?.ping || 0
    const lines = []
    if (prefs.fps || prefs.network)
      lines.push(
        Math.round(frames / sec) +
          ' FPS  ' +
          ((sec * 1000) / frames).toFixed(1) +
          ' ms  peak ' +
          maxFrame.toFixed(1) +
          ' ms',
      )
    if (prefs.network)
      lines.push(
        ping + ' ms RTT  ' + s.hz + ' Hz  ' + Math.round(snaps / sec) + ' snapshots/s',
        s.scores.length +
          '/16   ↓ ' +
          (down / 1000 / sec).toFixed(1) +
          ' ↑ ' +
          (up / 1000 / sec).toFixed(1) +
          ' kB/s',
        errors + ' corrections  ' + ((totalError * 100) / Math.max(1, errors)).toFixed(1) + ' cm avg',
      )
    $('debug').hidden = !lines.length
    text('debug', lines.join('\n'))
    down = up = frames = snaps = errors = totalError = maxFrame = 0
    lastStats = now
  }
}
