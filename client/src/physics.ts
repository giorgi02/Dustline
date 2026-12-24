import rules from '../../shared/rules.json' with { type: 'json' }
import sirocco from '../../shared/sirocco.json' with { type: 'json' }
import khamsin from '../../shared/khamsin.json' with { type: 'json' }
import type { Vec, Body, Input, Gun } from './protocol.ts'
export { rules as R }
export type Box = [string, number, number, number, number, number, number]
export type Level = {
  name: string
  /** Half extents of the playable ground on X and Z. */
  size: [number, number]
  /** Inner radius and building count of the backdrop ring. */
  skyline: [number, number]
  palms: [number, number, number][]
  wires: [number, number, number, number][]
  boxes: Box[]
  spawns: Vec[]
}
/**
 * In the server's rotation order. A state packet names the current one by index.
 * Boxes are rounded to the server's 32-bit floats. It reports a player on the 1.04 m well at
 * 1.03999996, which against an unrounded box is inside it: the client would crouch on every snapshot.
 */
export const maps = ([sirocco, khamsin] as unknown as Level[]).map((map) => ({
  ...map,
  boxes: map.boxes.map(([tag, ...sides]) => [tag, ...sides.map(Math.fround)] as Box),
}))
export let boxes = maps[0].boxes
export function setMap(index: number) {
  boxes = maps[index].boxes
}
const R = rules,
  dt = 1 / R.hz
export const speed = (b: Body) => Math.hypot(b.v[0], b.v[2])
export function clear([x, y, z]: Vec, h: number) {
  const r = R.radius
  for (const b of boxes)
    if (x + r > b[1] && x - r < b[4] && z + r > b[3] && z - r < b[6] && y + h > b[2] && y < b[5])
      return false
  return true
}
export function step(b: Body, i: Input, weapon: number) {
  const key = (bit: number) => (i.flags & bit ? 1 : 0)
  b.duck = !!key(32) || !clear(b.p, R.height)
  const h = b.duck ? R.duck : R.height,
    s = Math.sin(i.yaw),
    c = Math.cos(i.yaw)
  const f = key(1) - key(2),
    r = key(8) - key(4),
    mag = Math.hypot(f, r) || 1
  const dx = (r * c - f * s) / mag,
    dz = (-f * c - r * s) / mag
  const wish = R.weapons[weapon].speed * (b.duck ? 0.38 : key(64) ? 0.52 : 1),
    v = b.v,
    p = b.p
  if (b.ground && key(16)) {
    v[1] = R.jump
    b.ground = false
  }
  const old = speed(b)
  if (b.ground && old > 0) {
    const sc = Math.max(0, 1 - (Math.max(old, R.stop) * R.friction * dt) / old)
    v[0] *= sc
    v[2] *= sc
  }
  const add = Math.max(
    0,
    Math.min(
      (b.ground ? wish : R.airCap) - v[0] * dx - v[2] * dz,
      (b.ground ? R.accel : R.air) * wish * dt,
    ),
  )
  v[0] += add * dx
  v[2] += add * dz
  const sc = Math.min(1, R.maxSpeed / speed(b))
  for (let a = 0; a <= 2; a += 2) {
    v[a] *= sc
    const before = p[a],
      feet = p[1]
    p[a] += v[a] * dt
    if (!clear(p, h)) {
      p[1] += R.step
      const up = b.ground && clear(p, h)
      p[a] = before
      if (up && clear(p, h)) p[a] += v[a] * dt
      else {
        // Subtracting the step again can round to just below the floor and drop the player into it.
        p[1] = feet
        v[a] = 0
      }
    }
  }
  v[1] -= R.gravity * dt
  const [x, y, z] = p
  let ny = y + v[1] * dt - (b.ground ? R.step : 0),
    floor = 0
  b.ground = false
  for (const a of boxes) {
    if (x + R.radius <= a[1] || x - R.radius >= a[4] || z + R.radius <= a[3] || z - R.radius >= a[6])
      continue
    if (a[5] <= y) floor = Math.max(floor, a[5])
    if (a[2] >= y + h && ny + h > a[2]) {
      ny = a[2] - h
      v[1] = 0
    }
  }
  if (ny <= floor) {
    ny = floor
    b.ground = true
    v[1] = 0
  } else if (v[1] < 0) ny = y + v[1] * dt
  p[1] = ny
}
/** The secondary button slashes with the knife. The primary one wins. */
export const slashes = (slot: number, flags: number) => slot === 2 && (flags & 640) === 512
/** The taps to send again after a command: a reload, a knife attack or a throw pressed during a cooldown. */
export function keep(taps: number, action: number, g: Gun, requested: number) {
  if (action === 1 || !g.delay || requested !== g.slot) return 0
  return taps & (g.slot >= 2 ? 640 : 256)
}
export const usable = (g: Gun, slot: number) => slot < 3 || g.ammo[slot] > 0
export function predict(b: Body, g: Gun, i: Input) {
  g.delay = Math.max(0, g.delay - 1)
  g.recoil = Math.max(0, g.recoil - 0.0019)
  const down = !!(i.flags & 128)
  // The pistol needs a fresh press. One made during its cooldown waits for the slide.
  g.want = g.slot === 1 && (g.want || (down && !g.held))
  g.held = down
  if (g.delay) g.prime = 0
  let action = 0
  const j = g.slot,
    w = R.weapons[j]
  // A grenade that is spent cannot be drawn.
  if (i.weapon !== j && !g.delay && usable(g, i.weapon)) {
    g.slot = i.weapon
    g.reload = 0
    g.delay = R.switch
    g.recoil = 0
    g.want = false
    g.prime = 0
    action = 3
  } else if (g.reload) {
    g.want = false
    if (!--g.reload) {
      const take = Math.min(w.mag - g.ammo[j], g.reserve[j])
      g.ammo[j] += take
      g.reserve[j] -= take
    }
  } else if (!g.delay && j > 2) {
    // A grenade is readied by either button and thrown when both are up. Once pressed, the primary one wins.
    if (g.ammo[j] && i.flags & 640) g.prime = down || g.prime === 1 ? 1 : 2
    else if (g.ammo[j] && g.prime) {
      g.ammo[j]--
      g.delay = w.interval
      action = 1
    }
  } else if (!g.delay) {
    const slash = slashes(j, i.flags)
    const attack = j === 1 ? g.want : down || slash
    g.want = false
    if (j !== 2 && (i.flags & 256 || !g.ammo[j]) && g.ammo[j] < w.mag && g.reserve[j]) {
      g.reload = w.reload
      action = 2
    } else if (attack && (j === 2 || g.ammo[j])) {
      if (j !== 2) g.ammo[j]--
      g.delay = slash ? R.slash.interval : w.interval
      action = 1
    }
  }
  step(b, i, g.slot)
  // Like the server, kick with the stance this command ends in.
  if (action === 1) g.recoil = Math.min(0.078, g.recoil + w.kick * (b.duck ? 0.76 : 1))
  return action
}
