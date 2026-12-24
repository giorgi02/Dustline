import type { Vec } from './protocol.ts'
import { blast, bounce, hiss, shot, swing, footstep, handling, impact, pickup, pin } from './synth.ts'
import { reloads } from './reload.ts'
import { R } from './physics.ts'

/** The attack sound of a weapon. The secondary attack of the knife has its own. */
export const voice = (slot: number, second: boolean) => (slot > 2 ? 4 : slot + (second ? 1 : 0))
/** The cues of the effects that sound at a point in the world. */
export const cues: Record<number, number> = { 8: 13, 10: 14, 11: 15, 12: 17 }
export class Sound {
  ctx?: AudioContext
  master?: GainNode
  private selfSteps?: GainNode
  private steps: AudioBuffer[] = []
  // Takes of the attack sound for each gun, the stab, the slash and a throw.
  private shots: AudioBuffer[][] = []
  // The last step take of each player, then the last attack take of each player.
  private previous = new Int8Array(32).fill(-1)
  buffers: AudioBuffer[] = []
  /** The parts of a reload, in the order of reload.ts. */
  private handling: AudioBuffer[] = []
  /** What each player's reload has yet to sound, with its start time. */
  private queued: [AudioBufferSourceNode, number][][] = []
  start() {
    if (this.ctx) {
      void this.ctx.resume()
      return
    }
    const c = (this.ctx = new AudioContext({ latencyHint: 'interactive' }))
    this.master = c.createGain()
    this.master.connect(c.destination)
    this.selfSteps = c.createGain()
    this.selfSteps.gain.value = 0.4
    this.selfSteps.connect(this.master)
    const takes = (count: number, render: () => Float32Array) =>
      Array.from({ length: count }, () => {
        const data = render()
        const buffer = c.createBuffer(1, data.length, c.sampleRate)
        buffer.getChannelData(0).set(data)
        return buffer
      })
    this.shots = [
      takes(4, () => shot(c.sampleRate, false)),
      takes(4, () => shot(c.sampleRate, true)),
      takes(3, () => swing(c.sampleRate, false)),
      takes(3, () => swing(c.sampleRate, true)),
      takes(2, () => swing(c.sampleRate, true)),
    ]
    this.steps = takes(8, () => footstep(c.sampleRate))
    this.handling = [0, 1, 2].map((kind) => takes(1, () => handling(c.sampleRate, kind))[0])
    // The other cues, by number: short transients with a filtered noise tail and pitch sweep.
    for (const [cue, seconds, freq, noise, cut, gain] of [
      [3, 0.12, 890, 0.74, 0.9, 0.3],
      [5, 0.24, 171, 0.9, 0.21, 0.43],
      [6, 0.28, 94, 0.84, 0.14, 0.67],
      [7, 0.09, 1410, 0.18, 0.91, 0.29],
      [8, 0.11, 1030, 0.89, 0.91, 0.32],
      [9, 0.64, 94, 0.57, 0.09, 0.6],
      [10, 0.22, 420, 0.93, 0.49, 0.35],
    ]) {
      const buffer = c.createBuffer(1, Math.floor(seconds * c.sampleRate), c.sampleRate)
      const data = buffer.getChannelData(0)
      let low = 0,
        phase = 0
      for (let i = 0; i < data.length; i++) {
        const t = i / data.length
        low += (Math.random() * 2 - 1 - low) * cut
        phase += (2 * Math.PI * freq * (0.43 + 0.86 * Math.exp(-8 * t))) / c.sampleRate
        data[i] = Math.tanh(2 * (low * noise + (1 - noise) * Math.sin(phase))) * Math.exp(-6 * t) * gain
      }
      this.buffers[cue] = buffer
    }
    // The knife in a body, then on a wall.
    for (const wall of [0, 1]) this.buffers[11 + wall] = takes(1, () => impact(c.sampleRate, !!wall))[0]
    // An explosion, a grenade that bounces, one that lets out its smoke, the pin and a pickup.
    for (const [i, render] of [blast, bounce, hiss, pin, pickup].entries())
      this.buffers[13 + i] = takes(1, () => render(c.sampleRate))[0]
  }
  volume(v: number) {
    if (this.master) this.master.gain.value = v
  }
  listen(p: Vec, yaw: number) {
    if (!this.ctx) return
    const l = this.ctx.listener
    // Firefox has no listener parameters, only the older setters.
    if (!l.positionX) {
      l.setPosition(p[0], p[1] + 1.45, p[2])
      l.setOrientation(-Math.sin(yaw), 0, -Math.cos(yaw), 0, 1, 0)
      return
    }
    l.positionX.value = p[0]
    l.positionY.value = p[1] + 1.45
    l.positionZ.value = p[2]
    l.forwardX.value = -Math.sin(yaw)
    l.forwardZ.value = -Math.cos(yaw)
  }
  // Picks any take except the one this key played last.
  private take(takes: AudioBuffer[], key: number) {
    const last = Math.min(this.previous[key], takes.length - 1)
    const pick = Math.floor(Math.random() * (last < 0 ? takes.length : takes.length - 1))
    return takes[(this.previous[key] = last >= 0 && pick >= last ? pick + 1 : pick)]
  }
  /** Drops the rest of a player's reload, or of everyone's. A part that already sounds rings out. */
  hush(actor?: number) {
    this.queued.forEach((list, i) => {
      if (actor !== undefined && actor !== i) return
      for (const [src, start] of list.splice(0)) if (start > this.ctx!.currentTime) src.stop()
    })
  }
  play(kind: number, id = 0, p?: Vec, actor = 0) {
    if (kind === 2 || kind === 3) this.hush(actor)
    const c = this.ctx
    if (!c || !this.master?.gain.value) return
    const samples =
      kind === 1 || kind === 4
        ? [[0, 0]]
        : kind === 2
          ? reloads[id].cues.map(([part, time]) => [part, (time * R.weapons[id].reload) / R.hz])
          : kind === 3
            ? [
                [10, 0],
                [3, 0.11],
              ]
            : [[kind, 0]]
    for (const [i, time] of samples) {
      const src = c.createBufferSource()
      const step = kind === 4
      src.buffer = step
        ? this.take(this.steps, actor & 15)
        : kind === 1
          ? this.take(this.shots[id], 16 + (actor & 15))
          : (kind === 2 ? this.handling : this.buffers)[i]
      src.playbackRate.value = 0.95 + Math.random() * 0.1
      let out: AudioNode = src
      if (step) {
        // Strides land with uneven weight.
        const weight = c.createGain()
        weight.gain.value = 0.7 + Math.random() * 0.3
        src.connect((out = weight))
      }
      if (p) {
        const pan = c.createPanner()
        pan.panningModel = 'equalpower'
        pan.refDistance = kind === 13 ? 9 : kind === 1 ? 5 : 2
        pan.positionX.value = p[0]
        pan.positionY.value = p[1]
        pan.positionZ.value = p[2]
        out.connect(pan)
        pan.connect(this.master)
      } else out.connect(step ? this.selfSteps! : this.master)
      src.start(c.currentTime + time)
      if (kind === 2) (this.queued[actor] ??= []).push([src, c.currentTime + time])
    }
  }
}
