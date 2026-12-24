import { blend, sample, type Track } from './melee.ts'

/** The sounds of a reload, in the order of the takes in audio.ts. */
export const [release, insert, rack] = [0, 1, 2]

/**
 * Every time is a share of the reload from 0 to 1, so motion and sound follow the duration in the
 * rules. Each row of `gun` and `hand` is a time, X, Y, Z in metres and a pitch, yaw and roll in
 * radians. The gun moves relative to its rest, the palm of the left hand relative to the gun.
 */
type Reload = {
  gun: Track
  hand: Track
  /** The magazine is in the hand between these times. The hand holds `grip` at both. */
  take: number
  seat: number
  /** When the slide or bolt is let go. A slide locked open stays back until then. */
  loose: number
  /** How far the hand pulls the slide back. */
  slide?: Track
  cues: [sound: number, time: number][]
}

/** Where the left palm sits: on the handguard, or on the magazine of each gun. */
export const palm = [-0.042, -0.042, -0.374, 0, 0, 0]
const grips = [
  [-0.046, -0.168, -0.222, 0.95, 0, 0],
  [-0.04, -0.182, 0.03, 0.6, 0, 0],
]
export const gripOf = (slot: number) => grips[slot]
const still = [0, 0, 0, 0, 0, 0]

const rifle: Reload = {
  gun: [
    [0, ...still],
    [0.13, -0.035, 0.012, 0.02, 0.3, 0.04, -0.44],
    [0.2, -0.035, -0.006, 0.02, 0.24, 0.04, -0.54],
    [0.36, -0.03, 0.006, 0.02, 0.32, 0.05, -0.48],
    [0.53, -0.03, 0.002, 0.02, 0.31, 0.05, -0.5],
    [0.58, -0.032, 0.024, 0.02, 0.38, 0.05, -0.46],
    [0.66, -0.028, 0.004, 0.018, 0.26, 0.04, -0.36],
    [0.76, -0.02, -0.004, 0.012, 0.14, 0.02, -0.24],
    [0.83, -0.018, -0.008, 0.036, 0.17, 0.02, -0.27],
    [0.86, -0.012, -0.004, -0.004, 0.09, 0.01, -0.16],
    [1, ...still],
  ],
  hand: [
    [0, ...palm],
    [0.05, -0.062, -0.078, -0.35, 0.2, 0, 0],
    [0.14, ...grips[0]],
    [0.17, ...grips[0]],
    [0.27, -0.085, -0.37, -0.2, 0.8, 0, 0.1],
    [0.36, -0.16, -0.56, -0.12, 0.6, 0, 0.2],
    [0.42, -0.15, -0.54, -0.13, 0.65, 0, 0.18],
    [0.52, -0.056, -0.23, -0.218, 0.92, 0, 0.03],
    [0.58, ...grips[0]],
    [0.62, ...grips[0]],
    [0.76, -0.07, -0.02, -0.1, 0.35, 0, -0.35],
    [0.83, -0.07, -0.02, -0.035, 0.35, 0, -0.35],
    [0.88, -0.09, -0.05, -0.09, 0.25, 0, -0.2],
    [1, ...palm],
  ],
  take: 0.17,
  seat: 0.58,
  loose: 0.83,
  cues: [
    [release, 0.17],
    [insert, 0.57],
    [rack, 0.78],
  ],
}

const away = [-0.2, -0.52, 0.02, 0.4, 0, 0.1]
const pistol: Reload = {
  gun: [
    [0, ...still],
    [0.14, -0.06, 0.09, -0.04, 0.36, 0.06, -0.42],
    [0.22, -0.06, 0.078, -0.04, 0.31, 0.06, -0.5],
    [0.5, -0.06, 0.084, -0.04, 0.35, 0.06, -0.46],
    [0.56, -0.06, 0.106, -0.04, 0.42, 0.06, -0.42],
    [0.72, -0.05, 0.05, -0.03, 0.16, 0.05, -0.2],
    [0.81, -0.05, 0.046, -0.006, 0.2, 0.05, -0.22],
    [0.84, -0.04, 0.04, -0.042, 0.08, 0.04, -0.12],
    [1, ...still],
  ],
  hand: [
    [0, ...away],
    [0.17, ...grips[1]],
    [0.2, ...grips[1]],
    [0.33, -0.14, -0.48, 0.1, 0.5, 0, 0.1],
    [0.4, -0.13, -0.46, 0.1, 0.5, 0, 0.1],
    [0.51, -0.05, -0.24, 0.045, 0.6, 0, 0.02],
    [0.56, ...grips[1]],
    [0.6, ...grips[1]],
    [0.72, -0.05, 0.012, -0.01, 0.3, 0, -0.5],
    [0.81, -0.05, 0.012, 0.035, 0.3, 0, -0.5],
    [0.86, -0.08, -0.03, 0.04, 0.3, 0, -0.35],
    [1, ...away],
  ],
  take: 0.2,
  seat: 0.56,
  loose: 0.81,
  slide: [
    [0, 0],
    [0.73, 0],
    [0.81, 0.045],
    [0.835, 0],
    [1, 0],
  ],
  cues: [
    [release, 0.19],
    [insert, 0.55],
    [rack, 0.76],
  ],
}
/** In the order of the weapons in the rules. The knife has none. */
export const reloads = [rifle, pistol]

/** The share of a reload that has passed, `lead` ticks after the last one that ran. */
export const progress = (left: number, total: number, lead: number) =>
  left ? 1 - Math.max(0, left - lead) / total : 0

/** Poses of a remote player's left hand: on the gun, on the magazine, at the belt, on the bolt or slide. */
const [holding, magazine, belt, bolt] = [0, 1, 2, 3]
export const reloadPose = ({ take, seat, loose }: Reload, time: number) =>
  blend(
    [
      [0, holding],
      [take - 0.04, magazine],
      [take, magazine],
      [0.35, belt],
      [0.42, belt],
      [seat, magazine],
      [seat + 0.04, magazine],
      [loose - 0.07, bolt],
      [loose, bolt],
      [1, holding],
    ],
    time,
  )

/** The slide's travel. Without a reload under way `time` is 0. */
export function slideAt(time: number, empty: boolean) {
  const { slide, loose } = pistol
  return Math.max(sample(slide!, time)[0], empty && time < loose ? 0.039 : 0)
}
