import { R } from './physics.ts'
/** Rows of a time and the values at it. For the knife these are milliseconds, X, Y, Z in metres, pitch, yaw and roll. */
export type Track = number[][]

/** The knife at rest: low on the right, the point towards the crosshair, the edge turned slightly in. */
const rest = [0.158, -0.128, -0.37, 0.4, 0.36, -0.3]
const at = (time: number) => [time, ...rest]

// On the server the blade is out from the tick of the click, so both attacks wind up for only a few
// frames, land fast and spend most of their cooldown on the way back.
/** Drive the point into the crosshair, hold it there for a moment, then yank it out. */
export const stab: Track = [
  at(0),
  [34, 0.178, -0.125, -0.315, 0.27, 0.24, -0.42],
  [96, 0.045, -0.108, -0.545, 0.3, 0.15, -0.5],
  [146, 0.041, -0.105, -0.558, 0.29, 0.14, -0.54],
  [250, 0.142, -0.158, -0.4, 0.3, 0.26, -0.36],
  at(400),
]
/** Raise the blade on the right, sweep the edge down across the view, follow through and return from below. */
export const slash: Track = [
  at(0),
  [58, 0.212, -0.085, -0.385, 0.95, -0.28, -0.95],
  [112, 0.07, -0.112, -0.465, 0.62, 0.45, -1.2],
  [162, -0.12, -0.15, -0.42, 0.24, 1.12, -1.3],
  [222, -0.185, -0.185, -0.375, 0.1, 1.38, -1.2],
  [340, 0.045, -0.235, -0.345, 0.25, 0.82, -0.68],
  at(465),
]

/** A grenade at rest, upright in the hand. */
const carry = [0.17, -0.15, -0.37, 1.05, 0.2, -0.25]
// The arm stays drawn back while the button is held. The empty hand drops out of view until the next weapon.
/** Over the shoulder and far. */
export const toss: Track = [
  [0, ...carry],
  [68, 0.245, -0.05, -0.27, 1.55, 0.05, -0.35],
  [125, 0.12, 0.005, -0.5, 0.75, 0.12, -0.25],
  [195, 0.03, -0.13, -0.54, 0.1, 0.25, -0.2],
  [350, 0.1, -0.52, -0.42, 0.1, 0.25, -0.2],
]
/** Underhand and short. */
export const lob: Track = [
  [0, ...carry],
  [68, 0.2, -0.2, -0.3, 0.7, 0.15, -0.2],
  [125, 0.14, -0.11, -0.49, 1.2, 0.15, -0.2],
  [200, 0.13, -0.05, -0.52, 1.6, 0.15, -0.2],
  [370, 0.16, -0.52, -0.42, 1.2, 0.15, -0.2],
]
/** Where the arm is fully drawn back in both tracks, and where the grenade leaves the hand. */
export const cocked = 68
const release = 125
/** Milliseconds from letting go of the button until the grenade leaves the hand. */
export const wind = (R.throw.wind * 1000) / R.hz
/** The place in a throw's track some time after letting go, if the arm had been drawn back as far as `from`. */
export const throwing = (since: number, from: number) =>
  since < wind ? from + ((release - from) * since) / wind : release + since - wind

/**
 * Reads a track at a time in its own unit. The cubic passes through every key without
 * overshooting it, so speed carries through a strike and a turning point eases.
 */
export function sample(track: Track, time: number) {
  const last = track.length - 1
  const slope = (i: number, k: number) => (track[i + 1][k] - track[i][k]) / (track[i + 1][0] - track[i][0])
  const tangent = (i: number, k: number) => {
    if (i === 0 || i === last) return 0
    const a = slope(i - 1, k),
      b = slope(i, k)
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  }
  const t = Math.min(track[last][0], Math.max(0, time))
  let i = 0
  while (i < last - 1 && t >= track[i + 1][0]) i++
  const span = track[i + 1][0] - track[i][0],
    u = (t - track[i][0]) / span,
    v = 1 - u
  return track[i].slice(1).map(
    (_, n) =>
      track[i][n + 1] * (1 + 2 * u) * v * v +
      tangent(i, n + 1) * span * u * v * v +
      track[i + 1][n + 1] * u * u * (3 - 2 * u) -
      tangent(i + 1, n + 1) * span * u * u * v,
  )
}

/** Poses of a remote player's strike: rest, drawn back, thrust, raised to the right, cut to the left. */
const [idle, back, thrust, open, cut] = [0, 1, 2, 3, 4]
const strikes = {
  stab: [[0, idle], [60, back], [135, thrust], [185, thrust], [400, idle]],
  slash: [[0, idle], [80, open], [200, cut], [250, cut], [465, idle]],
  toss: [[0, idle], [40, open], [105, thrust], [180, thrust], [450, idle]],
}
/** The two poses to mix at this time and the share of the second, or nothing once the strike is over. */
export function strikePose(slashing: boolean, time: number, slot = 2) {
  return blend(slot > 2 ? strikes.toss : slashing ? strikes.slash : strikes.stab, time)
}
/** Reads a list of times and poses in the same way. */
export function blend(keys: number[][], time: number) {
  const i = keys.findIndex(([t]) => time < t)
  if (i < 1) return
  const [t0, from] = keys[i - 1],
    [t1, to] = keys[i]
  const u = (time - t0) / (t1 - t0)
  return { from, to, mix: u * u * (3 - 2 * u) }
}
