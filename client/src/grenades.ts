import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Batch, black, brass, metal } from './geometry.ts'
import { R } from './physics.ts'
import type { Nade, Snapshot, Vec } from './protocol.ts'

/** A fragmentation or smoke grenade around the origin, its top towards -Z like the blade of the knife. */
export function shell(smoke: boolean) {
  const b = new Batch()
  const top = smoke ? 0.05 : 0.036
  if (smoke) {
    b.cylinder(0x66716b, 0, 0, 0, 0.026, 0.026, 0.094, 16)
    b.cylinder(0xd9d5c6, 0, 0.018, 0, 0.0265, 0.0265, 0.014, 16)
    for (const y of [-0.046, 0.045]) b.cylinder(metal, 0, y, 0, 0.0272, 0.0272, 0.006, 16)
  } else {
    b.put(new T.SphereGeometry(0.03, 16, 12).scale(1, 1.22, 1), 0x4d5a33, 0, 0, 0)
    // Dark grooves around the body.
    for (const [y, r] of [[-0.014, 0.0282], [0.002, 0.0304], [0.018, 0.0268]])
      b.cylinder(0x333d22, 0, y, 0, r, r, 0.0022, 16)
  }
  b.cylinder(metal, 0, top + 0.006, 0, 0.011, 0.014, 0.018, 10)
  // The lever along the side and the ring of the pin.
  b.box(smoke ? metal : brass, 0, top + 0.014, 0.012, 0.012, 0.004, 0.032)
  b.box(smoke ? metal : brass, 0, top - 0.018, 0.031, 0.012, 0.062, 0.004, 0.06)
  b.put(new T.TorusGeometry(0.0105, 0.0016, 6, 14), black, 0.021, top + 0.006, 0, 0, 0.5)
  return mergeGeometries(b.parts).rotateX(-Math.PI / 2)
}

/** A soft, uneven ball of smoke. */
function puff() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const pen = canvas.getContext('2d')!
  const blob = (x: number, y: number, r: number, alpha: number) => {
    const shade = pen.createRadialGradient(x, y, 0, x, y, r)
    shade.addColorStop(0, 'rgba(255,255,255,' + alpha + ')')
    shade.addColorStop(0.55, 'rgba(255,255,255,' + alpha * 0.62 + ')')
    shade.addColorStop(1, 'rgba(255,255,255,0)')
    pen.fillStyle = shade
    pen.fillRect(0, 0, 128, 128)
  }
  blob(64, 64, 60, 0.85)
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4
    blob(64 + Math.cos(a) * 25, 64 + Math.sin(a) * 25, 17 + ((i * 7) % 5) * 4, 0.42)
  }
  return new T.CanvasTexture(canvas)
}

const radius = R.weapons[4].range,
  tint = 0xc4c1b8
/** The middle of a cloud lies this share of its radius over the grenade. */
const rise = 0.36
/** Seconds a cloud takes to fill and to thin out. */
const [fill, thin] = [0.7, 1.8]
/** The size and the density of a cloud at an age in seconds. */
export function cloudAt(age: number) {
  const left = R.throw.cloud / R.hz - age
  const grown = 1 - (1 - Math.min(1, Math.max(0, age / fill))) ** 3
  return { size: 0.15 + 0.85 * grown, density: T.MathUtils.smoothstep(left, 0, thin) }
}
type Cloud = { root: T.Group; paints: (T.SpriteMaterial | T.MeshBasicMaterial)[]; born: number }
/** Sprites of fire and of dust in one explosion. Three explosions fit before the oldest gives way. */
const [flames, dusts] = [7, 9]
type Bit = {
  sprite: T.Sprite
  born: number
  life: number
  from: number
  to: number
  peak: number
  v: T.Vector3
}

/** Everything about grenades that is drawn in the world: the ones in flight, clouds and explosions. */
export class Grenades {
  root = new T.Group()
  private shells = [shell(false), shell(true)]
  private paint = new T.MeshLambertMaterial({ vertexColors: true })
  private flying = new Map<number, T.Mesh>()
  private clouds = new Map<number, Cloud>()
  /** Clouds that have cleared, kept for the next ones. */
  private spare: Cloud[] = []
  private texture = puff()
  private sheet = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  private ball = new T.SphereGeometry(1, 24, 16)
  // Made once and reused. A material that comes and goes would compile its shader again and stall a frame.
  private fire = Array.from({ length: flames * 3 }, () => this.bit(true))
  private dust = Array.from({ length: dusts * 3 }, () => this.bit(false))
  private cursor = [0, 0]
  /** One of everything, drawn too small to see to prepare the shaders before they are needed. */
  samples = new T.Group()
  /** Closes the view of a camera inside a cloud. */
  veil = new T.Mesh(
    new T.SphereGeometry(0.12, 12, 8),
    new T.MeshBasicMaterial({
      color: tint,
      side: T.BackSide,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      fog: false,
    }),
  )
  constructor() {
    this.veil.renderOrder = 99
    this.veil.visible = false
    this.root.add(this.veil, this.samples)
    const cloud = this.cloud()
    this.spare.push(cloud)
    this.samples.add(
      new T.Mesh(this.ball, cloud.paints[0]),
      new T.Mesh(this.ball, this.veil.material),
      // Sparks, blood and debris in render.ts are made of this.
      new T.Mesh(this.ball, new T.MeshBasicMaterial()),
      new T.Mesh(this.shells[0], this.paint),
      new T.Mesh(this.sheet, cloud.paints[1]),
      ...[cloud.paints[2], this.fire[0].sprite.material, this.dust[0].sprite.material].map(
        (m) => new T.Sprite(m as T.SpriteMaterial),
      ),
    )
    for (const o of this.samples.children) o.frustumCulled = false
    this.samples.scale.setScalar(1e-5)
    this.samples.visible = false
  }
  private bit(glow: boolean): Bit {
    const sprite = new T.Sprite(
      new T.SpriteMaterial({
        map: this.texture,
        transparent: true,
        depthWrite: false,
        blending: glow ? T.AdditiveBlending : T.NormalBlending,
        fog: !glow,
      }),
    )
    sprite.renderOrder = glow ? 4 : 3
    sprite.visible = false
    this.root.add(sprite)
    return { sprite, born: 0, life: 0, from: 0, to: 0, peak: 0, v: new T.Vector3() }
  }
  private cloud(): Cloud {
    const root = new T.Group()
    // The solid heart is what hides players. The puffs are drawn over it and soften its outline.
    const heart = new T.MeshBasicMaterial({ color: tint, transparent: true, depthWrite: false })
    const core = new T.Mesh(this.ball, heart)
    core.scale.set(radius * 0.82, radius * 0.7, radius * 0.82)
    core.renderOrder = 1
    root.add(core)
    const paints = [0xdedbd2, tint, 0xa9a69d].map(
      (color, i) =>
        new T.SpriteMaterial({ map: this.texture, color, transparent: true, depthWrite: false, rotation: i * 2.1 }),
    )
    for (let i = 0; i < 32; i++) {
      // Points spread evenly over a ball, the lowest ones lifted off the ground.
      const y = 1 - (2 * i + 1) / 32,
        ring = Math.sqrt(1 - y * y),
        a = i * 2.39996
      const s = new T.Sprite(paints[Math.min(2, Math.floor((i + (i % 4) * 2) / 13))])
      s.position.set(Math.cos(a) * ring, Math.max(-0.28, y * 0.82), Math.sin(a) * ring).multiplyScalar(radius * 0.76)
      s.scale.setScalar(radius * (0.82 + ((i * 5) % 4) * 0.08))
      s.renderOrder = 2
      root.add(s)
    }
    // Mist on the ground blurs the line where the heart meets it.
    const mist = new T.MeshBasicMaterial({ map: this.texture, color: tint, transparent: true, depthWrite: false })
    const skirt = new T.Mesh(this.sheet, mist)
    skirt.position.y = 0.03 - radius * rise
    skirt.scale.setScalar(radius * 3.4)
    skirt.renderOrder = 2
    root.add(skirt)
    return { root, paints: [heart, mist, ...paints], born: 0 }
  }
  /** Places everything at a moment between two snapshots. */
  update(a: Snapshot, b: Snapshot, t: number, at: number, eye: T.Vector3, now: number, dt: number) {
    const live = new Set<number>()
    let blind = 0
    for (const n of b.nades) {
      live.add(n.id)
      if (n.kind === 2) blind = Math.max(blind, this.billow(n, b.tick, at, eye))
      else this.fly(n, a.nades.find((o) => o.id === n.id) ?? n, t, eye, dt)
    }
    for (const [id, mesh] of this.flying)
      if (!live.has(id) || this.clouds.has(id)) {
        mesh.removeFromParent()
        this.flying.delete(id)
      }
    for (const [id, cloud] of this.clouds)
      if (!live.has(id)) {
        cloud.root.removeFromParent()
        this.spare.push(cloud)
        this.clouds.delete(id)
      }
    this.veil.visible = blind > 0
    this.veil.material.opacity = blind
    this.veil.position.copy(eye)
    // A closed view needs no smoke behind the veil, and filling the screen with it is slow.
    for (const { root } of this.clouds.values()) root.visible = blind < 1
    for (const bit of [...this.fire, ...this.dust]) {
      const u = (now - bit.born) / bit.life
      bit.sprite.visible = u < 1 && blind < 1
      if (!(u < 1)) continue
      bit.sprite.scale.setScalar(bit.from + (bit.to - bit.from) * (1 - (1 - u) ** 3))
      bit.sprite.material.opacity = bit.peak * (1 - u)
      bit.sprite.position.addScaledVector(bit.v, dt)
    }
  }
  private fly(n: Nade, old: Nade, t: number, eye: T.Vector3, dt: number) {
    let mesh = this.flying.get(n.id)
    if (!mesh) {
      mesh = new T.Mesh(this.shells[n.kind], this.paint)
      // A little larger than life, so that it can be seen coming.
      mesh.scale.setScalar(1.5)
      this.flying.set(n.id, mesh)
      this.root.add(mesh)
    }
    const [x, y, z] = n.p.map((v, i) => old.p[i] + (v - old.p[i]) * t)
    const moved = Math.hypot(x - mesh.position.x, z - mesh.position.z)
    mesh.position.set(x, y, z)
    // It tumbles with the distance covered and lies still when it stops.
    if (moved < 2) mesh.rotation.set(mesh.rotation.x - Math.min(moved * 5, dt * 22), n.id, 0, 'YXZ')
    // One's own throw starts at the eye and would fill the view for a frame.
    mesh.visible = mesh.position.distanceTo(eye) > 0.6
  }
  /** Shapes a cloud and returns how much of the view it takes from the eye. */
  private billow(n: Nade, tick: number, at: number, eye: T.Vector3) {
    let cloud = this.clouds.get(n.id)
    if (!cloud) {
      this.clouds.set(n.id, (cloud = this.spare.pop() ?? this.cloud()))
      cloud.born = tick - n.age
      this.root.add(cloud.root)
    }
    const age = (at - cloud.born) / R.hz,
      { size, density } = cloudAt(age)
    const { root, paints } = cloud
    root.position.set(n.p[0], n.p[1] + radius * rise * size, n.p[2])
    root.scale.setScalar(size)
    for (const m of paints) m.opacity = density
    // A slow turn keeps the smoke alive.
    root.rotation.y = age * 0.06
    const d = Math.hypot(eye.x - root.position.x, (eye.y - root.position.y) / 0.85, eye.z - root.position.z)
    return density * (1 - T.MathUtils.smoothstep(d / (radius * size), 0.84, 1.02))
  }
  /** Fire and dust. Without effects only the fire is left. */
  blast(p: Vec, now: number, fx: boolean) {
    const add = (
      color: number, glow: boolean, life: number, from: number, to: number, peak: number, spread: number, rise: number,
    ) => {
      const pool = glow ? this.fire : this.dust
      const bit = pool[this.cursor[+glow]++ % pool.length],
        { sprite } = bit
      sprite.material.color.set(color)
      sprite.material.rotation = Math.random() * 6
      const away = new T.Vector3(Math.random() - 0.5, Math.random() * 0.6, Math.random() - 0.5)
      sprite.position.fromArray(p).addScaledVector(away, spread)
      sprite.position.y += 0.35
      Object.assign(bit, { born: now, life, from, to, peak, v: away.multiplyScalar(spread).setY(rise) })
    }
    add(0xfff3c8, true, 150, 1.6, 5, 1, 0, 0)
    for (let i = 0; i < flames - 1; i++) add(i % 2 ? 0xff8a2a : 0xffb84d, true, 260 + i * 40, 0.7, 2.6, 0.9, 1.6, 1.2)
    if (fx)
      for (let i = 0; i < dusts; i++) add(i % 3 ? 0x7b6a55 : 0x3d3833, false, 900 + i * 90, 0.9, 3.8, 0.7, 2.6, 0.8)
  }
}
