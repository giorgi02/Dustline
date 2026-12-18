import type { Vec } from './protocol.ts'
import footstepsUrl from './footsteps.wav'

// Five 320 ms mono clips, mixed from Kenney Impact Sounds (CC0).
const STEP_COUNT = 5
const STEP_LENGTH = 0.32

export class Sound {
  ctx?: AudioContext
  master?: GainNode
  private selfSteps?: GainNode
  private footsteps?: AudioBuffer
  private previousStep = new Int8Array(16).fill(-1)
  buffers: AudioBuffer[] = []
  start() {
    if (this.ctx) {
      void this.ctx.resume()
      return
    }
    const c = (this.ctx = new AudioContext({ latencyHint: 'interactive' }))
    this.master = c.createGain()
    this.master.connect(c.destination)
    this.selfSteps = c.createGain()
    this.selfSteps.gain.value = 0.62
    this.selfSteps.connect(this.master)
    void fetch(footstepsUrl)
      .then((response) => response.arrayBuffer())
      .then((data) => c.decodeAudioData(data))
      .then((buffer) => { this.footsteps = buffer })
      .catch(() => console.warn('Using fallback footsteps'))
    // Short synthesised transients with a filtered noise tail and pitch sweep.
    for (const [seconds, freq, noise, cut, gain] of [
      [0.48, 156, 0.86, 0.58, 1.2],
      [0.32, 245, 0.89, 0.85, 0.95],
      [0.22, 230, 1, 0.12, 0.78],
      [0.12, 890, 0.74, 0.9, 0.3],
      [0.17, 138, 0.94, 0.23, 0.52],
      [0.24, 171, 0.9, 0.21, 0.43],
      [0.28, 94, 0.84, 0.14, 0.67],
      [0.09, 1410, 0.18, 0.91, 0.29],
      [0.11, 1030, 0.89, 0.91, 0.32],
      [0.64, 94, 0.57, 0.09, 0.6],
      [0.22, 420, 0.93, 0.49, 0.35],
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
      this.buffers.push(buffer)
    }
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
  play(kind: number, id = 0, p?: Vec, actor = 0) {
    const c = this.ctx
    if (!c || !this.master?.gain.value) return
    const samples =
      kind === 1
        ? [[id, 0]]
        : kind === 2
          ? [
              [3, 0],
              [10, 0.44],
              [3, 1.09],
            ]
          : kind === 3
            ? [
                [10, 0],
                [3, 0.11],
              ]
            : [[kind, 0]]
    for (const [i, time] of samples) {
      const src = c.createBufferSource()
      const step = kind === 4 ? this.footsteps : undefined
      src.buffer = step ?? this.buffers[i]
      src.playbackRate.value = 0.95 + Math.random() * 0.1
      if (p) {
        const pan = c.createPanner()
        pan.panningModel = 'equalpower'
        pan.refDistance = kind === 1 ? 5 : 2
        pan.positionX.value = p[0]
        pan.positionY.value = p[1]
        pan.positionZ.value = p[2]
        src.connect(pan)
        pan.connect(this.master)
      } else src.connect(kind === 4 ? this.selfSteps! : this.master)
      if (step) {
        // Exclude this player's last clip, even when other players step between strides.
        const last = this.previousStep[actor]
        const pick = Math.floor(Math.random() * (last < 0 ? STEP_COUNT : STEP_COUNT - 1))
        const clip = last >= 0 && pick >= last ? pick + 1 : pick
        this.previousStep[actor] = clip
        src.start(c.currentTime, clip * STEP_LENGTH, STEP_LENGTH)
      } else src.start(c.currentTime + time)
    }
  }
}
