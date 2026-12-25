import test from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { once } from 'node:events'
import { Decoder, join, input, scale, vote } from '../src/protocol.ts'
import { step, speed, predict, keep, clear, setMap, maps, R } from '../src/physics.ts'
import { characterOf, weaponName } from '../src/teams.ts'
import { sample, slash, stab, strikePose } from '../src/melee.ts'
import { gripOf, palm, progress, reloadPose, reloads, slideAt } from '../src/reload.ts'
import { Sound } from '../src/audio.ts'
import { Surfaces } from '../src/tracers.ts'
import * as T from 'three'
import { run, sleep, url, base } from './harness.mjs'
import { traffic } from './load.mjs'
const cmd = (flags = 0) => ({ flags, seq: 1, weapon: 0, yaw: 0, pitch: 0 })
const body = (...p) => ({ p, v: [0, 0, 0], duck: false, ground: true })
test('little endian controls, effects and truncated packets', () => {
  const bytes = input({ seq: 0x01020304, flags: 385, weapon: 2, yaw: 1 / scale, pitch: -1 / scale })
  assert.deepEqual([...new Uint8Array(bytes)], [2, 4, 3, 2, 1, 129, 1, 1, 0, 255, 255, 2])
  const d = new Decoder()
  const e = d.read(
    new Uint8Array([132, 1, 2, 1, 4, 3, 100, 0, 200, 0, 156, 255, 0, 0, 0, 0, 0, 0]).buffer,
  )
  assert.deepEqual(e.start, [1, 2, -1])
  assert.equal(e.victim, 4)
  assert.throws(() => d.read(Uint8Array.of(131, 0).buffer))
  assert.deepEqual([...join('Vega', 2)], [1, 2, 86, 101, 103, 97])
})
test('fixed step motion, crouch passage, stairs and diagonal cap', () => {
  const a = body(8, 0, -17)
  for (let n = 0; n < 60; n++) step(a, cmd(2), 0)
  assert.equal(a.p[1], 2)
  step(a, cmd(16), 0)
  assert(a.v[1] > 0 && !a.ground)
  const b = body(-21, 0, -19)
  for (let n = 0; n < 15; n++) step(b, cmd(5), 0)
  assert(Math.abs(speed(b) - 5.9) < 0.001)
  const c = body(-22, 0, -5.5)
  assert(!clear(c.p, R.height))
  step(c, cmd(), 0)
  assert(c.duck)
  for (let n = 0; n < 60; n++) step(c, cmd(1), 0)
  assert(!c.duck)
})
test('replaying from a server position never sinks into or crouches on any surface', (t) => {
  t.after(() => setMap(0))
  for (const [index, map] of maps.entries()) {
    setMap(index)
    for (const [tag, x, y, z, a, top, c] of map.boxes)
      for (const u of [0.1, 0.5, 0.9])
        for (const w of [0.1, 0.5, 0.9]) {
          // Snapshots carry 32-bit floats.
          const p = [x + (a - x) * u, top, z + (c - z) * w].map(Math.fround)
          if (!clear([p[0], top + 0.001, p[2]], R.height)) continue
          const where = map.name + ' ' + tag + ' ' + [x, y, z]
          const still = body(...p)
          step(still, cmd(), 0)
          assert(still.p[1] === p[1] && still.ground && !still.duck, where)
          // Walk into whatever is next to it, such as the pillar on the well or a parapet.
          for (const flags of [1, 2, 4, 8]) {
            const b = body(...p)
            for (let n = 0; n < 60; n++) {
              step(b, cmd(flags), 0)
              assert(!b.duck && clear(b.p, R.height), where)
            }
          }
        }
  }
})
test('all spawns of every map connect through walkable routes including the stairs', (t) => {
  t.after(() => setMap(0))
  for (const [index, map] of maps.entries()) {
    setMap(index)
    const visited = new Map()
    const queue = [map.spawns[0]]
    const r = R.radius
    // Flood a 25 cm grid. Limit both climb and descent so routes work both ways.
    while (queue.length) {
      let [x, y, z] = queue.pop()
      const key = x + ',' + z
      if (visited.has(key) || Math.abs(x) >= map.size[0] || Math.abs(z) >= map.size[1]) continue
      let ground = 0
      for (const b of map.boxes) {
        if (b[2] === 0 && x + r > b[1] && z + r > b[3] && x - r < b[4] && z - r < b[6])
          ground = Math.max(ground, b[5])
      }
      if (Math.abs(ground - y) > R.step || !clear([x, ground, z], R.height)) continue
      visited.set(key, ground)
      queue.push(
        [x + 0.25, ground, z],
        [x - 0.25, ground, z],
        [x, ground, z + 0.25],
        [x, ground, z - 0.25],
      )
    }
    assert(map.spawns.length >= 16)
    assert(map.spawns.some((p) => p[1] > 0))
    for (const [x, y, z] of map.spawns)
      assert.equal(visited.get(x + ',' + z), y, map.name + ' spawn ' + x + ',' + z)
  }
})
test('prediction mirrors fire interval and magazine', () => {
  const gun = {
    slot: 0,
    delay: 0,
    reload: 0,
    held: false,
    want: false,
    ammo: [30, 12, 0],
    reserve: [120, 60, 0],
    recoil: 0,
  }
  const a = body(2, 0, -4)
  for (let i = 0; i < 7; i++) assert.equal(predict(a, gun, cmd(128)), i % 6 === 0 ? 1 : 0)
  assert.equal(gun.ammo[0], 28)
  // A pistol click during the cooldown fires once the slide is back, as on the server.
  for (let i = 0; i < 30; i++) predict(a, gun, { ...cmd(), weapon: 1 })
  assert.deepEqual([gun.slot, gun.delay], [1, 0])
  const shots = []
  for (let i = 0; i < 50; i++)
    if (predict(a, gun, { ...cmd(i % 10 < 4 ? 128 : 0), weapon: 1 }) === 1) shots.push(i)
  assert.deepEqual(shots, [0, 12, 24, 36, 48])
  for (let i = 0; i < 40; i++) assert.equal(predict(a, gun, { ...cmd(128), weapon: 1 }), i === 10 ? 1 : 0)
  // The knife stabs with the primary button and slashes with the secondary one, each at its own pace.
  for (let i = 0; i < 30; i++) predict(a, gun, { ...cmd(), weapon: 2 })
  for (const [flags, pace] of [[128, R.weapons[2].interval], [512, R.slash.interval], [640, R.weapons[2].interval]]) {
    assert.equal(predict(a, gun, { ...cmd(flags), weapon: 2 }), 1)
    assert.equal(gun.delay, pace)
    for (let i = 0; i < pace; i++) predict(a, gun, { ...cmd(), weapon: 2 })
  }
})
test('grenades are thrown once, and a spent one cannot be drawn', () => {
  const gun = { slot: 0, delay: 0, reload: 0, held: false, want: false, ammo: [30, 12, 0, 1, 1], reserve: [120, 60, 0, 0, 0], recoil: 0 }
  const a = body(2, 0, -4)
  const run = (weapon, flags, ticks) =>
    Array.from({ length: ticks }, () => predict(a, gun, { ...cmd(flags), weapon })).filter((action) => action === 1).length
  for (const [slot, flags] of [[3, 128], [4, 512]]) {
    assert.equal(run(slot, 0, R.switch + 2), 0)
    assert.equal(gun.slot, slot)
    // Holding the button readies it, letting go throws, and only once.
    assert.equal(run(slot, flags, 200), 0)
    assert.equal(gun.prime, flags === 128 ? 1 : 2)
    assert.equal(run(slot, 0, 1), 1)
    assert.equal(gun.ammo[slot], 0)
    run(slot, flags, 60)
    assert.equal(run(slot, 0, 60), 0)
    run(0, 0, 60)
    run(slot, 0, 60)
    assert.equal(gun.slot, 0)
  }
  // Another weapon puts a readied grenade away unused.
  gun.ammo[3] = 1
  run(3, 0, 30)
  run(3, 128, 10)
  assert.equal(run(0, 0, 60), 0)
  assert.deepEqual([gun.slot, gun.prime, gun.ammo[3]], [0, 0, 1])
  // Adding the primary button turns a lob into a throw, in whatever order they are released.
  run(3, 0, 30)
  for (const flags of [512, 640, 512]) run(3, flags, 5)
  assert.equal(gun.prime, 1)
  assert.equal(run(3, 0, 5), 1)
  // A click during the draw is kept for the throw, like one with the knife.
  assert.equal(keep(128, 0, { ...gun, slot: 3, delay: 5 }, 3), 128)
})
test('grenades in a state packet', () => {
  const packet = new Uint8Array(60 + 1 + 20 + 1 + 9)
  const d = new DataView(packet.buffer)
  packet[0] = 131
  packet[60] = 2
  packet.set([7, 1, 1, 20], 61)
  for (const [i, v] of [150, 7, -2000].entries()) d.setInt16(65 + i * 2, v, true)
  packet.set([8, 0, 2, 192], 71)
  // Then two smokes and rounds left on the ground.
  packet.set([1, 5, 0, 24], 81)
  d.setInt16(85, 300, true)
  const { nades, loot } = new Decoder().read(packet.buffer)
  assert.deepEqual(loot, [{ id: 5, frag: 0, smoke: 2, ammo: true, p: [3, 0, 0] }])
  assert.deepEqual(nades, [
    { id: 263, kind: 1, age: 80, p: [1.5, 0.07, -20] },
    { id: 8, kind: 2, age: 768, p: [0, 0, 0] },
  ])
})
test('the recap of an elimination and the votes in a state packet', () => {
  assert.deepEqual([...vote(1)], [4, 1])
  const packet = new Uint8Array(60 + 3 + 4 + 2)
  packet[0] = 131
  packet[54] = 90
  packet.set([6, 128 + 64 + 1, 23], 60)
  // Only the results carry the votes.
  packet[1] = 1
  packet.set([0, 255, 3, 2], 63)
  const { fall, ballot } = new Decoder().read(packet.buffer)
  assert.deepEqual(fall, { by: 6, figure: 1, weapon: 1, head: true, metres: 23 })
  assert.deepEqual(ballot, { next: 0, own: 255, votes: [3, 2] })
  const alive = new Decoder().read(new Uint8Array([131, ...new Array(61).fill(0)]).buffer)
  assert.equal(alive.fall ?? alive.ballot, undefined)
})
test('a pose tells who cannot be hurt yet', () => {
  const packet = new Uint8Array(60 + 15 + 2)
  packet.set([131], 0)
  packet[10] = packet[12] = 1
  packet[60 + 12] = 2 | (1 << 2) | (1 << 5)
  const { shielded, team, figure } = new Decoder().read(packet.buffer).players[0]
  assert.deepEqual([shielded, team, figure], [true, 1, 0])
})
test('a click during a knife cooldown lands as soon as it ends', () => {
  const gun = { slot: 0, delay: 0, reload: 0, held: false, want: false, ammo: [30, 12, 0], reserve: [120, 60, 0], recoil: 0 }
  const a = body(2, 0, -4)
  // Runs one tick like the client does, with a tap that began in it.
  let taps = 0
  const tick = (tap = 0, weapon = 2) => {
    const flags = taps | tap
    const action = predict(a, gun, { ...cmd(flags), weapon })
    taps = keep(flags, action, gun, weapon)
    return action
  }
  // A click right after drawing waits for the draw, and strikes once.
  assert.equal(tick(), 3)
  const attacks = []
  for (let i = 1; i <= 80; i++) if (tick(i === 3 ? 128 : 0) === 1) attacks.push(i)
  assert.deepEqual(attacks, [R.switch])
  // Clicks of either button at any pace attack at every chance.
  for (const [flag, pace] of [[128, R.weapons[2].interval], [512, R.slash.interval]])
    for (const every of [8, 13, 20]) {
      const times = []
      for (let i = 0; i < 400; i++) if (tick(i % every ? 0 : flag) === 1) times.push(i)
      for (let i = 0; i < 60; i++) tick()
      times.slice(1).forEach((t, i) => assert(t - times[i] < Math.max(pace, every) + 1, flag + ' ' + every))
    }
  // Guns keep a reload but no shot, and choosing another weapon drops everything.
  assert.equal(keep(128 | 256 | 512, 0, { ...gun, slot: 1, delay: 5 }, 1), 256)
  assert.equal(keep(128, 0, { ...gun, slot: 2, delay: 5 }, 0), 0)
})
test('knife animations start and end at rest, stay continuous and fit their cooldown', () => {
  for (const [track, slashing, ticks] of [[stab, false, R.weapons[2].interval], [slash, true, R.slash.interval]]) {
    const end = (ticks * 1000) / R.hz
    assert(track.at(-1)[0] <= end && !strikePose(slashing, end))
    assert.deepEqual(sample(track, 0), sample(track, end))
    for (const [time, ...pose] of track)
      sample(track, time).forEach((v, i) => assert(Math.abs(v - pose[i]) < 1e-9))
    for (let t = 1; t <= end; t++) {
      const [a, b] = [sample(track, t - 1), sample(track, t)]
      // No jump larger than 1.5 cm or 0.06 rad in a millisecond.
      a.forEach((v, i) => assert(Math.abs(v - b[i]) < (i < 3 ? 0.015 : 0.06), t + ' ' + i))
    }
  }
})
test('each fighter names weapons of their own and shares the grenades', () => {
  const names = (character) => R.weapons.map((_, slot) => weaponName(character, slot))
  assert.deepEqual(names(characterOf(1, 1)), ['M4', 'M9', 'Bayonet', 'Frag', 'Smoke'])
  assert.deepEqual(names(characterOf(2, 0)), ['AR-30', 'K-12', 'Talon', 'Frag', 'Smoke'])
  assert.deepEqual([0, 1].map((figure) => characterOf(0, figure)), [0, 1])
})
test('reload animations start and end at rest, stay continuous and keep the magazine in the hand', () => {
  for (const [slot, plan] of reloads.entries()) {
    const total = (R.weapons[slot].reload * 1000) / R.hz
    for (const time of [0, 1]) assert(sample(plan.gun, time).every((v) => v === 0))
    // The rifle's left hand returns to the handguard. The pistol's stays below the view.
    if (slot === 0) for (const time of [0, 1]) assert.deepEqual(sample(plan.hand, time), palm)
    else for (const time of [0, 1]) assert(sample(plan.hand, time)[1] < -0.5)
    for (const track of [plan.gun, plan.hand, plan.slide].filter(Boolean)) {
      assert.deepEqual([track[0][0], track.at(-1)[0]], [0, 1])
      track.slice(1).forEach((key, i) => assert(key[0] > track[i][0]))
      for (let t = 1; t <= total; t++) {
        const [a, b] = [sample(track, (t - 1) / total), sample(track, t / total)]
        // No jump larger than 1 cm or 0.04 rad in a millisecond.
        a.forEach((v, i) => assert(Math.abs(v - b[i]) < (i < 3 ? 0.01 : 0.04), slot + ' ' + t + ' ' + i))
      }
    }
    // The magazine changes owner without moving only if the hand holds it the same way both times.
    for (const time of [plan.take, plan.seat])
      sample(plan.hand, time).forEach((v, i) => assert(Math.abs(v - gripOf(slot)[i]) < 1e-9))
    const times = plan.cues.map(([, time]) => time)
    assert.deepEqual(times, [...times].sort())
    assert(times[0] <= plan.take && times[1] <= plan.seat && times[2] < plan.loose)
    // Other players see the same order of events.
    assert.deepEqual([reloadPose(plan, 0).from, reloadPose(plan, 0.999).to], [0, 0])
    assert.equal(reloadPose(plan, plan.take).mix, 0)
    assert(!reloadPose(plan, 1))
  }
  assert.deepEqual([progress(0, 98, 0.5), progress(98, 98, 0), progress(1, 98, 1)], [0, 0, 1])
  // An empty pistol stays open until the slide is let go. Otherwise it only opens when pulled.
  assert.deepEqual([slideAt(0, true), slideAt(0.5, true), slideAt(1, true)], [0.039, 0.039, 0])
  assert.deepEqual([slideAt(0, false), slideAt(0.5, false), slideAt(reloads[1].loose, false)], [0, 0, 0.045])
})
test('a cut reload stops the sounds it has yet to play', () => {
  const started = []
  const node = () => ({ gain: { value: 1 }, connect() {} })
  const ctx = {
    currentTime: 10,
    sampleRate: 8000,
    createGain: node,
    createBuffer: (_, n) => ({ getChannelData: () => new Float32Array(n) }),
    createBufferSource: () => ({
      playbackRate: {},
      connect() {},
      start(at) {
        this.at = at
        started.push(this)
      },
      stop() {
        this.stopped = true
      },
    }),
  }
  globalThis.AudioContext = function () {
    return ctx
  }
  const sound = new Sound()
  sound.start()
  sound.play(2, 0, undefined, 3)
  sound.play(2, 1, undefined, 4)
  assert.deepEqual(started.map((s) => s.at), reloads.flatMap(({ cues }, i) => cues.map(([, t]) => 10 + (t * R.weapons[i].reload) / R.hz)))
  // One second in, the first part has sounded. Changing the weapon drops the rest of that player only.
  ctx.currentTime = 11
  sound.play(3, 1, undefined, 3)
  assert.deepEqual(started.slice(0, 6).map((s) => !!s.stopped), [false, true, true, false, false, false])
  sound.hush()
  assert.deepEqual(started.slice(0, 6).map((s) => !!s.stopped), [false, true, true, false, false, true])
  delete globalThis.AudioContext
})
test(
  'Rust server and TS client agree on movement, capacity, malformed inputs and disconnects',
  { timeout: 12000 },
  () =>
    run(async () => {
      async function reject(payload, afterJoin = false) {
        const socket = new WebSocket(url)
        await once(socket, 'open')
        const closed = once(socket, 'close')
        if (afterJoin) socket.send(join('Malformed'))
        socket.send(payload)
        await closed
      }
      await reject(join('<bad>'))
      await reject(new Uint8Array([2, 1, 2]), true)
      await reject(new Uint8Array(80), true)
      const clients = await traffic(16)
      try {
        await sleep(140)
        const first = clients[0],
          s = first.state
        // The roster lists everyone, but opponents out of sight are not sent.
        assert.equal(s.scores.length, 16)
        for (const c of clients) assert(c.state.players[c.id])
        assert(first.full > 0 && s.scores.every((row) => row.rank === 1))
        assert.equal(s.map, 0)
        // Everyone sees the same fighters. Sixteen draws of one kind have a chance of 1 in 32768.
        const figures = []
        for (const c of clients) figures[c.id] = c.state.players[c.id].figure
        for (const c of clients) c.state.players.forEach((p, i) => assert(!p || p.figure === figures[i]))
        assert.deepEqual([...new Set(figures)].sort(), [0, 1])
        const rejected = new WebSocket(url)
        await once(rejected, 'open')
        const reply = once(rejected, 'message')
        rejected.send(join('Extra'))
        const [bytes] = await reply
        assert.deepEqual([...bytes], [255, 2])
        const b = body(...s.p)
        for (let n = 1; n <= 5; n++) {
          const i = { ...cmd(9), seq: n }
          step(b, i, 0)
          first.ws.send(input(i))
        }
        for (let n = 0; n < 30 && first.state.ack !== 5; n++) await sleep(10)
        assert.equal(first.state.ack, 5)
        assert(Math.hypot(...b.p.map((v, j) => v - first.state.p[j])) < 0.001)
        for (const c of clients.slice(1)) c.ws.close()
        await sleep(220)
        assert.equal(first.state.scores.length, 1)
        first.ws.send(input({ ...cmd(), seq: 5 }))
        await once(first.ws, 'close')
        await sleep(70)
        assert.deepEqual(
          [...new Uint8Array(await (await fetch(base + '/ws/status')).arrayBuffer())],
          [128, 0, 0, 0, 0, 0],
        )
      } finally {
        for (const c of clients) c.ws.close()
      }
    }),
)
test('team room is separate, holds eight a side and reports both teams', { timeout: 12000 }, () =>
  run(async () => {
    const status = async () => [...new Uint8Array(await (await fetch(base + '/ws/status')).arrayBuffer())]
    async function refusal(side) {
      const socket = new WebSocket(url)
      await once(socket, 'open')
      const reply = once(socket, 'message')
      socket.send(join('Extra', side))
      const [bytes] = await reply
      return [...bytes]
    }
    const teams = await traffic(16, true)
    const free = await traffic(2)
    try {
      await sleep(200)
      assert.deepEqual(await status(), [128, 2, 0, 0, 8, 8])
      const s = teams[1].state
      assert.equal(s.scores.length, 16)
      assert.deepEqual(s.teams, [0, 0])
      for (const row of s.scores) {
        assert.equal(row.team, 1 + (Number(row.name.slice(4)) % 2))
        // Teammates are always sent.
        const pose = s.players[row.id]
        assert(pose || row.team !== teams[1].state.players[teams[1].id].team)
        if (pose) assert.deepEqual([pose.team, pose.ground], [row.team, true])
      }
      assert.equal(free[0].state.scores.length, 2)
      assert(free[0].state.scores.every((row) => row.team === 0))
      assert.deepEqual(await refusal(1), [255, 2])
      teams[0].ws.close()
      await sleep(150)
      assert.deepEqual(await refusal(2), [255, 3])
      assert.deepEqual(await status(), [128, 2, 0, 0, 7, 8])
    } finally {
      for (const c of [...teams, ...free]) c.ws.close()
    }
  }),
)
test('bullet holes find the drawn surface in front of a wall', () => {
  // A door stands 7 cm out from the wall that stops the bullet.
  const scenery = new T.Group()
  const wall = new T.Mesh(new T.BoxGeometry(6, 4, 1)),
    door = new T.Mesh(new T.BoxGeometry(1, 2, 0.14))
  wall.position.set(10, 2, -5.5)
  door.position.set(10, 1, -5)
  scenery.add(wall, door)
  const surfaces = new Surfaces(scenery),
    ray = new T.Ray()
  const shoot = (x, y) => surfaces.meet(new T.Vector3(x, y, -4.6), new T.Vector3(x, y, -5.06), ray)
  for (const [x, y, z] of [
    [10.2, 1, -4.93],
    [12, 1, -5],
    [10.2, 3, -5],
  ]) {
    const hit = shoot(x, y)
    assert(Math.abs(hit.point.z - z) < 1e-6, x + ' ' + y)
    assert(hit.normal.distanceTo(new T.Vector3(0, 0, 1)) < 1e-6)
  }
  assert.equal(shoot(14, 1), undefined)
})
