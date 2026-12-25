import type { Snapshot, Shot, Gun, Fall } from './protocol.ts'
import { R, maps } from './physics.ts'
import { characterOf, sides, weaponName } from './teams.ts'
export const $ = (id: string) => document.getElementById(id)!
const icons: Record<string, string> = {
  user: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a6 6 0 016-6h4a6 6 0 016 6v2"/>',
  users:
    '<circle cx="9" cy="7" r="3.5"/><path d="M2 21v-2a6 6 0 016-6h2a6 6 0 016 6v2M16 4a4 4 0 010 7M18 14q4 1 4 6"/>',
  volume: '<path d="M3 9h4l5-5v16l-5-5H3zM16 8q3 4 0 8M19 4q6 8 0 16"/>',
  silent: '<path d="M3 9h4l5-5v16l-5-5H3zM16 9l6 6m-6 0 6-6"/>',
  target: '<circle cx="12" cy="12" r="8"/><path d="M1 12h5m12 0h5M12 1v5m0 12v5m0-11v2"/>',
  map: '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1116 0z"/><circle cx="12" cy="10" r="2.6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  dice: '<g transform="rotate(15 12 12)"><rect x="4" y="4" width="16" height="16" rx="3"/><path stroke-width="2.8" d="M8 8h.01M16 16h.01M12 12h.01M16 8h.01M8 16h.01"/></g>',
  go: '<path stroke-linecap="square" stroke-linejoin="miter" d="m4 5 7 7-7 7M13 5l7 7-7 7"/>',
  keyboard:
    '<rect x="1" y="5" width="22" height="14" rx="2"/><path d="M5 9h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M5 12h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M8 15h8"/>',
  settings:
    '<path d="M10 2h4l.6 2.5 2 .9L19 4l2.5 3.5-1.8 1.9.3 2.6 2 1-.9 4-2.6-.1-1.7 1.8.3 2.2-4 1.1-1.2-2H10l-2.1 1.4-3.1-2.5 1-2.4-1-1.9-2.6-.5v-4l2.6-.6 1-2-1-2.2L8 3.1l1.6 1z"/><circle cx="12" cy="12" r="3.5"/>',
  close: '<path d="m5 5 14 14m0-14L5 19"/>',
}
const icon = (name: string) => '<svg aria-hidden="true" viewBox="0 0 24 24">' + icons[name] + '</svg>'
document
  .querySelectorAll<HTMLElement>('[data-icon]')
  .forEach((i) => (i.innerHTML = icon(i.dataset.icon!)))
document
  .querySelectorAll<HTMLElement>('[data-open]')
  .forEach((i) => (i.onclick = () => ($(i.dataset.open!) as HTMLDialogElement).showModal()))
document
  .querySelectorAll<HTMLElement>('[data-close]')
  .forEach((i) => (i.onclick = () => i.closest('dialog')!.close()))
const grit = document.createElement('canvas')
grit.width = grit.height = 380
const ctx = grit.getContext('2d')!
ctx.fillRect(0, 0, 380, 380)
for (let i = 0; i < 4050; i++)
  ctx.clearRect(
    Math.random() * 380,
    Math.random() * 380,
    Math.random() ** 6 * 2.6 + 0.35,
    Math.random() * 1.4 + 0.25,
  )
$('lobby').style.setProperty('--grit', 'url(' + grit.toDataURL() + ')')
for (const [name, key] of Object.entries({
  Move: 'W A S D',
  'Aim / Fire': 'Mouse / LMB',
  'Knife stab / Slash': 'LMB / RMB',
  'Jump / Bunny hop': 'Space',
  Walk: 'Shift',
  Crouch: 'Ctrl or C',
  Reload: 'R',
  'Rifle / Pistol / Knife': '1 / 2 / 3',
  'Last weapon': 'Q',
  'Grenade / Smoke': '4 / 5',
  'Throw far / Lob': 'Release LMB / RMB',
  'Cycle weapon': 'Wheel',
  'Vote for a map': '1 / 2 in the results',
  Scoreboard: 'Tab',
  'Game menu': 'Esc',
})) {
  const row = document.createElement('div')
  row.innerHTML = name + '<kbd>' + key + '</kbd>'
  $('keys').append(row)
}
export const prefs = {
  sensitivity: 1,
  fov: 75,
  master: 65,
  sfx: 85,
  quality: 'High',
  resolution: 100,
  effects: true,
  cross: '#baff74',
  size: 21,
  fps: false,
  network: false,
  muted: false,
}
try {
  Object.assign(prefs, JSON.parse(localStorage.getItem('dustline.settings') || '{}'))
} catch {}
type Key = keyof typeof prefs
export function options(change: () => void) {
  const update = () => {
    localStorage.setItem('dustline.settings', JSON.stringify(prefs))
    $('mute').innerHTML = icon(prefs.muted ? 'silent' : 'volume')
    $('mute').setAttribute('aria-label', prefs.muted ? 'Enable audio' : 'Mute audio')
    $('cross').style.setProperty('--c', prefs.cross)
    $('cross').style.setProperty('--s', prefs.size + 'px')
    change()
  }
  function opt(k: Key, title: string, min = 0, max = 100, step = 1) {
    const v = prefs[k],
      label = document.createElement('label')
    label.textContent = title
    const field = document.createElement(k === 'quality' ? 'select' : 'input')
    const output = document.createElement('output')
    if (field instanceof HTMLInputElement) {
      field.type = typeof v === 'boolean' ? 'checkbox' : typeof v === 'number' ? 'range' : 'color'
      field.min = String(min)
      field.max = String(max)
      field.step = String(step)
      field.checked = !!v
    } else for (const s of ['High', 'Low', 'Off']) field.add(new Option(s, s))
    field.value = String(v)
    field.oninput = () => {
      const value =
        typeof v === 'number'
          ? +field.value
          : typeof v === 'boolean'
            ? (field as HTMLInputElement).checked
            : field.value
      Object.assign(prefs, { [k]: value })
      output.value = String(value)
      update()
    }
    label.append(field)
    if (typeof v === 'number') {
      output.value = String(v)
      label.append(output)
    }
    $('options').append(label)
  }
  opt('sensitivity', 'Mouse sensitivity', 0.1, 4, 0.05)
  opt('fov', 'Vertical field of view', 55, 100)
  opt('master', 'Master volume')
  opt('sfx', 'Sound effects volume')
  opt('quality', 'Graphics / shadows')
  opt('resolution', 'Render resolution (%)', 50, 125, 5)
  opt('effects', 'Visual effects')
  opt('cross', 'Crosshair color')
  opt('size', 'Crosshair size', 6, 42)
  opt('fps', 'FPS counter')
  opt('network', 'Network statistics')
  $('mute').onclick = () => {
    prefs.muted = !prefs.muted
    update()
  }
  update()
}
export const text = (el: string, v: string) => {
  if ($(el).textContent !== v) $(el).textContent = v
}
const time = (n: number) => String(n).padStart(2, '0')
let renderedScores: Snapshot['scores'] | undefined
function markup(id: string, html: string) {
  const el = $(id)
  if (el.dataset.value !== html) {
    el.dataset.value = html
    el.innerHTML = html
  }
}
/** Tells an eliminated player who did it, with what and from how far. */
function recap(s: Snapshot, { by, figure, weapon, head, metres }: Fall, id: number) {
  const killer = s.scores.find((p) => p.id === by),
    name = weaponName(characterOf(killer?.team || 0, figure), weapon)
  if (by === id) return 'By your own ' + name
  return 'By ' + (killer?.name || 'Player') + '  ·  ' + name + (head ? ' headshot' : '') + '  ·  ' + metres + ' m'
}
export function hud(s: Snapshot, id: number, g: Gun, tab: boolean) {
  const me = s.players[id]!,
    // The frozen results may list a player who left this seat to a newcomer, who has life 0.
    score = me.life ? s.scores.find((p) => p.id === id) : undefined
  const sec = Math.ceil(s.remaining / 64)
  text('timer', time(Math.floor(sec / 60)) + ':' + time(sec % 60))
  // Team 0 means the free-for-all room.
  const team = me.team
  for (const n of [1, 2]) {
    const el = $('score-' + n)
    el.hidden = !team
    el.classList.toggle('own', n === team)
    el.style.setProperty('--team', sides[n].color)
    text('score-' + n, String(s.teams[n - 1]))
  }
  $('hud').style.setProperty('--team', sides[team].color)
  text('stats', (team ? sides[team].name + '   ·   ' : '') + 'K ' + (score?.kills || 0) + '   /   D ' + (score?.deaths || 0))
  const j = g.slot
  markup('ammo','<small>' + weaponName(characterOf(team, me.figure), j) + '</small> ' +
    (j >= 2 ? '' : g.ammo[j] + ' <small>/ ' + g.reserve[j] + '</small>'))
  // A thrown grenade is struck off until the next life.
  markup(
    'nades',
    [3, 4].map((i) => '<span' + (g.ammo[i] ? '' : ' class="off"') + '><kbd>' + (i + 1) + '</kbd>' + R.weapons[i].name + (g.ammo[i] > 1 ? ' ×' + g.ammo[i] : '') + '</span>').join(''),
  )
  markup('health','<small>✚</small> ' + me.hp)
  text(
    'hint',
    !me.hp || s.results
      ? ''
      : g.reload
        ? 'Reloading'
        : j < 2 && !g.ammo[j] && !g.reserve[j]
          ? 'Empty · Switch weapon'
          : me.shielded
            ? 'Protected until you attack'
            : '',
  )
  $('dead').hidden = !!me.hp || s.results
  $('cross').hidden = !me.hp || s.results
  if (!me.hp) {
    text('respawn', 'Respawning in ' + (s.respawn / 64).toFixed(1) + 's')
    text('recap', s.fall ? recap(s, s.fall, id) : '')
  }
  $('board').hidden = !s.results && !tab
  if ($('board').hidden) return
  const winners = s.scores.filter((row) => row.rank === 1),
    [a, b] = s.teams
  text(
    'round',
    !s.results
      ? 'Scoreboard'
      : team
        ? a === b
          ? 'Draw · ' + a + '–' + b
          : sides[a > b ? 1 : 2].name + ' win · ' + Math.max(a, b) + '–' + Math.min(a, b)
        : winners.length === 1
          ? winners[0].name + ' wins'
          : 'Draw · ' + winners.length + ' tied',
  )
  text('rules', team ? 'TEAM DEATHMATCH' : 'FREE-FOR-ALL')
  text('place', maps[s.map].name.toUpperCase())
  text('next', s.ballot ? 'Next match on ' + maps[s.ballot.next].name + ' in ' + sec + 's' : '')
  $('vote').hidden = !s.ballot
  if (s.ballot) {
    const { own, votes } = s.ballot
    markup(
      'vote',
      '<small>Vote for the next map</small>' +
        maps.map((m, i) => '<span' + (i === own ? ' class="own"' : '') + '><kbd>' + (i + 1) + '</kbd>' + m.name + ' <strong>' + votes[i] + '</strong></span>').join(''),
    )
  }
  if (renderedScores === s.scores) return
  renderedScores = s.scores
  const tbody = document.querySelector('tbody')!
  tbody.replaceChildren()
  // Teams are listed one after the other, the leading one first.
  const order = !team ? [0] : a >= b ? [1, 2] : [2, 1]
  const rows = order.flatMap((side) => [side, ...s.scores.filter((p) => !side || p.team === side)])
  for (const p of rows) {
    const tr = document.createElement('tr')
    if (typeof p === 'number') {
      if (!p) continue
      tr.className = 'side'
      tr.style.setProperty('--team', sides[p].color)
      for (const value of ['', sides[p].name, s.teams[p - 1], '', '', '']) {
        const td = document.createElement('td')
        td.textContent = String(value)
        tr.append(td)
      }
      tbody.append(tr)
      continue
    }
    if (p.id === id && me.life) tr.className = 'me'
    for (const value of [
      p.rank,
      p.name,
      p.kills,
      p.deaths,
      (p.kills / Math.max(1, p.deaths)).toFixed(2),
      p.ping + ' ms',
    ]) {
      const td = document.createElement('td')
      td.textContent = String(value)
      tr.append(td)
    }
    tbody.append(tr)
  }
}
function flash(id: string, ms: number) {
  $(id).animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms })
}
/** Lights up what a pickup has filled: the grenades, then the rounds of the rifle and the pistol. */
export function gain(info: number) {
  const light = (el: Element) =>
    el.animate([{ background: '#ffc039', color: '#121313' }, {}], { duration: 700, easing: 'ease-in' })
  // The next state redraws the counters, so wait for it.
  setTimeout(() => {
    for (const i of [0, 1]) if (info & (1 << i)) light($('nades').children[i])
    if (info & 12) light($('ammo'))
  }, 40)
}
export function feedback(e: Shot, s: Snapshot, id: number, yaw: number) {
  if (![1, 7, 9].includes(e.kind) || e.victim === 255) return
  if (e.actor === id && e.victim !== id) {
    $('hit').style.setProperty('--c', e.info & 2 ? '#ff4928' : 'white')
    flash('hit', 220)
  }
  if (e.victim === id) {
    const dir = Math.atan2(e.start[0] - s.p[0], s.p[2] - e.start[2]) + yaw
    $('direction').style.transform = 'translate(-50%,-50%) rotate(' + dir + 'rad)'
    flash('direction', 650)
    flash('hurt', 380)
    if (e.kind === 7) {
      // A slash leaves a long gash across the view, a stab a short one.
      $('cut').style.transform =
        'translate(-50%,-50%) rotate(' + (e.info & 4 ? '-28deg)' : '64deg) scale(0.45, 1.5)')
      flash('cut', 520)
    }
  }
  if (e.info & 2) {
    const name = (n: number) => {
      const player = s.scores.find((p) => p.id === n),
        el = document.createElement('span')
      el.textContent = player?.name || 'Player'
      if (player?.team) el.style.color = sides[player.team].color
      return el
    }
    // The killer may be out of sight, so the effect itself tells which fighter it was.
    const team = s.scores.find((p) => p.id === e.actor)?.team || 0,
      weapon = weaponName(characterOf(team, (e.info >> 5) & 1), e.weapon)
    const row = document.createElement('div')
    row.append(
      name(e.actor),
      '  ›  ' + weapon + (e.info & 1 ? ' ✧' : '') + '  ›  ',
      name(e.victim),
    )
    if (e.actor === id) row.className = 'own'
    $('feed').prepend(row)
    if ($('feed').childElementCount > 5) $('feed').lastChild!.remove()
    setTimeout(() => row.remove(), 4300)
  }
}
