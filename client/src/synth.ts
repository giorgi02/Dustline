// Gunshots, the knife swing and footsteps. Every call renders a new take, so a cue that
// repeats quickly can rotate through several instead of replaying identical samples.

const rand = (a: number, b: number) => a + Math.random() * (b - a)

// A strike that rises over `attack` seconds, then decays with time constant `decay`.
const hit = (t: number, attack: number, decay: number) =>
  t < 0 ? 0 : (1 - Math.exp(-t / attack)) * Math.exp(-t / decay)

/** White noise shaped by an envelope of time in seconds. */
function noise(rate: number, seconds: number, env: (t: number) => number) {
  const x = new Float32Array(Math.floor(seconds * rate))
  for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * env(i / rate)
  return x
}

/** Second-order filter from the RBJ cookbook, applied in place. */
function filter(x: Float32Array, rate: number, kind: 'low' | 'high' | 'band', freq: number, q = 0.707) {
  const w = (2 * Math.PI * Math.min(freq, rate * 0.45)) / rate,
    cos = Math.cos(w),
    alpha = Math.sin(w) / (2 * q),
    a0 = 1 + alpha
  const b1 = kind === 'low' ? 1 - cos : kind === 'high' ? -1 - cos : 0,
    b0 = kind === 'band' ? alpha : Math.abs(b1) / 2,
    b2 = kind === 'band' ? -alpha : b0
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 + 2 * cos * y1 - (1 - alpha) * y2) / a0
    x2 = x1
    x1 = x[i]
    y2 = y1
    x[i] = y1 = y
  }
  return x
}

/** Scales in place so the loudest sample is `peak`, after fading the last 8 ms to silence. */
function level(x: Float32Array, peak: number, rate = 0) {
  const fade = Math.floor(rate * 0.008)
  let top = 1e-9
  for (let i = 0; i < x.length; i++) {
    if (x.length - i <= fade) x[i] *= (x.length - 1 - i) / fade
    top = Math.max(top, Math.abs(x[i]))
  }
  for (let i = 0; i < x.length; i++) x[i] *= peak / top
  return x
}

/**
 * A short crack, a band of muzzle noise, a falling low thump and a dull tail. Most of the
 * energy sits below 2 kHz, and the top is rolled off so automatic fire does not hiss.
 */
export function shot(rate: number, pistol: boolean) {
  const seconds = pistol ? 0.3 : 0.4,
    tune = rand(0.93, 1.07)
  const crack = level(
    filter(
      noise(rate, seconds, (t) => Math.exp(-t / 0.0025)),
      rate,
      'high',
      1500,
    ),
    1,
  )
  const body = level(
    filter(
      noise(rate, seconds, (t) => hit(t, 0.0005, pistol ? 0.02 : 0.03)),
      rate,
      'band',
      (pistol ? 1150 : 750) * tune,
    ),
    1,
  )
  const tail = level(
    filter(
      noise(rate, seconds, (t) => hit(t, 0.015, pistol ? 0.06 : 0.09)),
      rate,
      'low',
      pistol ? 1500 : 1200,
    ),
    1,
  )
  const out = new Float32Array(crack.length)
  let phase = 0
  for (let i = 0; i < out.length; i++) {
    const t = i / rate
    const freq = pistol ? 80 + 170 * Math.exp(-t / 0.014) : 58 + 130 * Math.exp(-t / 0.018)
    phase += (2 * Math.PI * tune * freq) / rate
    const thump = Math.sin(phase) * Math.exp(-t / (pistol ? 0.035 : 0.055))
    out[i] = Math.tanh(1.5 * (0.7 * crack[i] + body[i] + 0.4 * thump + 0.4 * tail[i]))
  }
  return level(filter(out, rate, 'low', 6500), pistol ? 0.55 : 0.6, rate)
}

/** One metal part striking another: a tick of noise and a few short ringing modes. */
function clack(x: Float32Array, rate: number, start: number, pitch: number, decay: number, gain: number) {
  const from = Math.floor(start * rate)
  for (let i = from; i < x.length; i++) {
    const t = (i - from) / rate
    let ring = 0
    for (const [ratio, share] of [[1, 0.6], [1.83, 0.3], [2.71, 0.18]])
      ring += share * Math.sin(2 * Math.PI * pitch * ratio * t) * Math.exp((-t * ratio) / decay)
    x[i] += gain * (hit(t, 0.0003, decay) * ring + 0.7 * (Math.random() * 2 - 1) * hit(t, 0.0003, 0.004))
  }
}
/** Two parts sliding along each other between two times. */
const scrape = (rate: number, seconds: number, from: number, to: number) =>
  level(
    filter(
      noise(rate, seconds, (t) => (t > from && t < to ? Math.sin((Math.PI * (t - from)) / (to - from)) : 0)),
      rate,
      'band',
      2100,
    ),
    1,
  )

/**
 * The hands at work in a reload. 0 frees the magazine and draws it out, 1 seats a new one with a
 * low knock, 2 pulls the bolt or slide back and lets it slam forward.
 */
export function handling(rate: number, kind: number) {
  const seconds = [0.2, 0.18, 0.24][kind]
  const out = scrape(rate, seconds, ...([[0.02, 0.15], [0, 0.03], [0.01, 0.075]][kind] as [number, number]))
  for (let i = 0; i < out.length; i++) out[i] *= [0.16, 0.12, 0.2][kind]
  if (kind === 0) clack(out, rate, 0, 1650, 0.012, 0.7)
  if (kind === 1) {
    clack(out, rate, 0.02, 330, 0.024, 0.9)
    clack(out, rate, 0.026, 1350, 0.014, 0.6)
  }
  if (kind === 2) {
    clack(out, rate, 0.004, 1150, 0.012, 0.45)
    clack(out, rate, 0.09, 720, 0.022, 1)
    clack(out, rate, 0.093, 1900, 0.012, 0.45)
  }
  return level(filter(out, rate, 'low', 6500), [0.24, 0.32, 0.34][kind], rate)
}

/** The knife landing: a dull wet thud in a body, or a hard ring and falling grit on a wall. */
export function impact(rate: number, wall: boolean) {
  const seconds = wall ? 0.26 : 0.2
  const out = level(
    filter(
      noise(rate, seconds, (t) => (wall ? hit(t, 0.0005, 0.012) + 0.25 * hit(t - 0.03, 0.01, 0.05) : hit(t, 0.002, 0.03))),
      rate,
      'band',
      wall ? 2300 : 620,
    ),
    wall ? 0.5 : 1,
  )
  if (wall) {
    clack(out, rate, 0, 2350, 0.035, 0.7)
    clack(out, rate, 0.004, 760, 0.012, 0.5)
  } else {
    let phase = 0
    for (let i = 0; i < out.length; i++) {
      const t = i / rate
      phase += (2 * Math.PI * (75 + 90 * Math.exp(-t / 0.02))) / rate
      out[i] += 0.8 * Math.sin(phase) * hit(t, 0.001, 0.04)
    }
  }
  return level(filter(out, rate, 'low', wall ? 7500 : 3500), wall ? 0.36 : 0.5, rate)
}

/** A grenade going off: a hard crack, a deep falling boom and debris raining down after it. */
export function blast(rate: number) {
  const seconds = 1.5
  const crack = level(filter(noise(rate, seconds, (t) => hit(t, 0.0004, 0.012)), rate, 'high', 900), 1)
  const body = level(filter(noise(rate, seconds, (t) => hit(t, 0.002, 0.11)), rate, 'low', 700), 1)
  const rumble = level(filter(noise(rate, seconds, (t) => hit(t, 0.03, 0.34)), rate, 'low', 210), 1)
  let grain = 0
  const debris = level(
    filter(
      noise(rate, seconds, (t) => {
        if (Math.random() < 0.004) grain = Math.random() ** 3
        return grain * hit(t - 0.18, 0.12, 0.3)
      }),
      rate,
      'band',
      2600,
    ),
    1,
  )
  let phase = 0
  for (let i = 0; i < body.length; i++) {
    const t = i / rate
    phase += (2 * Math.PI * (36 + 95 * Math.exp(-t / 0.06))) / rate
    const boom = Math.sin(phase) * hit(t, 0.002, 0.24)
    body[i] = Math.tanh(1.7 * (0.8 * crack[i] + body[i] + 1.1 * boom + 0.7 * rumble[i])) + 0.12 * debris[i]
  }
  return level(filter(body, rate, 'low', 6000), 0.95, rate)
}
/** A grenade striking the ground or a wall. */
export function bounce(rate: number) {
  const out = new Float32Array(Math.floor(0.14 * rate))
  clack(out, rate, 0, 1240, 0.016, 0.7)
  clack(out, rate, 0.002, 410, 0.02, 0.8)
  return level(filter(out, rate, 'low', 5500), 0.34, rate)
}
/** Smoke rushing out: a pop, then a hiss that slowly gives out. */
export function hiss(rate: number) {
  const out = filter(
    filter(noise(rate, 2.4, (t) => 1.6 * hit(t, 0.001, 0.02) + hit(t, 0.08, 0.7)), rate, 'high', 700),
    rate,
    'low',
    4200,
  )
  return level(out, 0.34, rate)
}
/** Rounds and gear being picked up. */
export function pickup(rate: number) {
  const out = new Float32Array(Math.floor(0.2 * rate))
  clack(out, rate, 0, 520, 0.018, 0.7)
  clack(out, rate, 0.05, 1750, 0.013, 0.5)
  clack(out, rate, 0.085, 2300, 0.016, 0.6)
  return level(out, 0.26, rate)
}
/** The pin coming out. */
export function pin(rate: number) {
  const out = new Float32Array(Math.floor(0.14 * rate))
  clack(out, rate, 0, 2850, 0.02, 0.6)
  clack(out, rate, 0.045, 3400, 0.014, 0.4)
  return level(out, 0.22, rate)
}

/**
 * Air over the blade: noise that swells and brightens towards the middle of the strike.
 * A slash moves more air for longer than a stab.
 */
export function swing(rate: number, slash: boolean) {
  const out = new Float32Array(Math.floor((slash ? 0.27 : 0.17) * rate)),
    middle = rand(0.38, 0.48)
  let low = 0
  for (let i = 0; i < out.length; i++) {
    const speed = Math.exp(-(((i / out.length - middle) / 0.2) ** 2))
    low += (Math.random() * 2 - 1 - low) * Math.min(1, ((0.02 + 0.07 * speed) * 48000) / rate)
    out[i] = low * speed
  }
  return level(filter(out, rate, 'high', 300), 0.4, rate)
}

/**
 * A boot on packed sand: a soft heel thud, the ball of the foot a moment later, and a
 * little grit under both. There is no hard click and little energy below 150 Hz.
 */
export function footstep(rate: number) {
  const seconds = 0.24,
    toe = rand(0.05, 0.08),
    press = rand(0.35, 0.6),
    hold = Math.max(1, Math.floor(rate * 0.0025))
  const thud = level(
    filter(
      filter(
        noise(rate, seconds, (t) => hit(t, 0.003, 0.024) + press * hit(t - toe, 0.003, 0.018)),
        rate,
        'low',
        rand(380, 520),
      ),
      rate,
      'high',
      150,
    ),
    1,
  )
  // Grains of a few milliseconds stand in for sand shifting under the sole.
  let grain = 0
  const grit = level(
    filter(
      filter(
        noise(rate, seconds, (t) => {
          if (Math.round(t * rate) % hold === 0) grain = Math.random() ** 2
          return grain * (hit(t, 0.006, 0.04) + press * hit(t - toe, 0.006, 0.05))
        }),
        rate,
        'high',
        900,
      ),
      rate,
      'low',
      3200,
    ),
    rand(0.2, 0.35),
  )
  for (let i = 0; i < thud.length; i++) thud[i] += grit[i]
  return level(thud, 0.42, rate)
}
