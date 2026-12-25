import * as T from 'three'

/** The muzzles of each character's rifle and pistol, relative to the gun. */
export const muzzles = [
  [new T.Vector3(0, 0.026, -0.64), new T.Vector3(0, 0.022, -0.275)],
  [new T.Vector3(0, 0, -0.715), new T.Vector3(0, 0.023, -0.275)],
]

const speed = 170,
  length = 7,
  /** Milliseconds the tail of one's own streak stays at the muzzle. Seen from behind it is too short afterwards. */
  hold = 45,
  streaks = 48,
  marks = 128
/** Milliseconds a bullet hole stays, and how many of them it takes to shrink away. */
const [stay, shrink] = [8000, 500]
/**
 * The triangles of a map's scenery, sorted into cells of a metre. Testing all of them takes milliseconds
 * for each shot, the few around a hit take microseconds.
 */
export class Surfaces {
  private points: number[] = []
  private cells = new Map<number, number[]>()
  private corners = [new T.Vector3(), new T.Vector3(), new T.Vector3()] as const
  private found = new T.Vector3()
  constructor(scenery: T.Object3D) {
    scenery.updateMatrixWorld(true)
    scenery.traverse((o) => {
      if (!(o instanceof T.Mesh)) return
      const at = (o.geometry as T.BufferGeometry).getAttribute('position'),
        index = o.geometry.getIndex()
      for (let i = 0; i < (index ? index.count : at.count); i += 3) {
        this.corners.forEach((corner, k) =>
          corner.fromBufferAttribute(at, index ? index.getX(i + k) : i + k).applyMatrix4(o.matrixWorld),
        )
        const [a, b, c] = this.corners,
          id = this.points.length
        this.points.push(...a, ...b, ...c)
        this.around(
          a.clone().min(b).min(c),
          a.clone().max(b).max(c),
          (key) => {
            const cell = this.cells.get(key)
            if (cell) cell.push(id)
            else this.cells.set(key, [id])
          },
        )
      }
    })
  }
  private around(low: T.Vector3, high: T.Vector3, visit: (key: number) => void) {
    // The backdrop beyond the playable ground is never hit.
    const from = (v: number) => Math.max(-50, Math.floor(v)),
      to = (v: number) => Math.min(49, Math.floor(v))
    for (let x = from(low.x); x <= to(high.x); x++)
      for (let y = from(low.y); y <= to(high.y); y++)
        for (let z = from(low.z); z <= to(high.z); z++) visit((x + 50) * 10000 + (y + 50) * 100 + z + 50)
  }
  /** The first surface between two points and the way it faces. */
  meet(from: T.Vector3, to: T.Vector3, ray: T.Ray) {
    const [a, b, c] = this.corners
    let best = from.distanceTo(to),
      hit: { point: T.Vector3; normal: T.Vector3 } | undefined
    ray.origin.copy(from)
    ray.direction.copy(to).sub(from).normalize()
    this.around(from.clone().min(to), from.clone().max(to), (key) => {
      for (const id of this.cells.get(key) ?? []) {
        a.fromArray(this.points, id)
        b.fromArray(this.points, id + 3)
        c.fromArray(this.points, id + 6)
        if (!ray.intersectTriangle(a, b, c, true, this.found)) continue
        const far = this.found.distanceTo(from)
        if (far > best) continue
        best = far
        hit = { point: this.found.clone(), normal: b.clone().sub(a).cross(c.sub(a)).normalize() }
      }
    })
    return hit
  }
}
/** The clock of a streak starts when it is first drawn, so that it is always seen leaving the muzzle. */
type Streak = { from: T.Vector3; along: T.Vector3; dist: number; born?: number; own: boolean }

/** A chipped, dark hole with a pale rim. */
function hole() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const pen = canvas.getContext('2d')!
  const chip = (radius: number, rough: number, color: string) => {
    pen.beginPath()
    for (let i = 0; i < 18; i++) {
      const r = radius + Math.sin(i * 5.3) * rough,
        a = (i / 18) * Math.PI * 2
      pen.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r)
    }
    pen.fillStyle = color
    pen.fill()
  }
  chip(26, 4, 'rgba(236,214,178,0.5)')
  chip(17, 2.5, 'rgba(74,56,42,0.85)')
  chip(10, 1.2, 'rgb(20,16,14)')
  return new T.CanvasTexture(canvas)
}

/** The visible part of gunfire: streaks from the muzzle to the hit, and the holes they leave. One draw call each. */
export class Tracers {
  root = new T.Group()
  private live: Streak[] = []
  private burst = new Map<number, { count: number; time: number }>()
  private corners = new Float32Array(streaks * 12)
  private tints = new Float32Array(streaks * 12)
  private lines: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  private holes: T.InstancedMesh
  private born = new Float64Array(marks).fill(-Infinity)
  private spots = Array.from({ length: marks }, () => new T.Matrix4())
  private cursor = 0
  private side = new T.Vector3()
  private point = new T.Vector3()
  private matrix = new T.Matrix4()
  private ray = new T.Ray()
  private known = new Map<T.Object3D, Surfaces>()
  constructor() {
    const shape = new T.BufferGeometry()
    shape.setAttribute('position', new T.BufferAttribute(this.corners, 3).setUsage(T.DynamicDrawUsage))
    shape.setAttribute('color', new T.BufferAttribute(this.tints, 3).setUsage(T.DynamicDrawUsage))
    // Two corners at the tail and two at the tip.
    shape.setIndex(Array.from({ length: streaks }, (_, i) => [0, 1, 3, 0, 3, 2].map((k) => i * 4 + k)).flat())
    // Solid, so that smoke in front of a streak hides it and smoke behind it does not.
    this.lines = new T.Mesh(shape, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide, fog: false }))
    this.holes = new T.InstancedMesh(
      new T.PlaneGeometry(0.1, 0.1),
      new T.MeshBasicMaterial({
        map: hole(),
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      marks,
    )
    for (const m of [this.lines, this.holes]) m.frustumCulled = false
    this.clear()
    this.root.add(this.lines, this.holes)
  }
  /** Sorts the scenery of a map, once. */
  surfaces(scenery: T.Object3D) {
    let known = this.known.get(scenery)
    if (!known) this.known.set(scenery, (known = new Surfaces(scenery)))
    return known
  }
  /** Whether this shot shows: every one of the pistol, and the first and then every third in a burst of the rifle. */
  due(actor: number, weapon: number, now: number) {
    const last = this.burst.get(actor)
    const count = last && now - last.time < 300 ? last.count + 1 : 0
    this.burst.set(actor, { count, time: now })
    return weapon === 1 || count % 3 === 0
  }
  /** Starts a streak. One's own is fainter. */
  shoot(from: T.Vector3, to: T.Vector3, own: boolean) {
    const along = to.clone().sub(from),
      dist = along.length()
    if (dist < 3) return
    if (this.live.length === streaks) this.live.shift()
    this.live.push({ from: from.clone(), along: along.divideScalar(dist), dist, own })
  }
  /** Leaves a hole where a shot meets the scenery, which can stand out a little from the walls it collides with. */
  mark(start: T.Vector3, end: T.Vector3, scenery: T.Object3D, now: number) {
    const along = this.side.copy(end).sub(start),
      dist = along.length()
    along.divideScalar(dist)
    const hit = this.surfaces(scenery).meet(
      end.clone().addScaledVector(along, -Math.min(dist, 0.4)),
      end.clone().addScaledVector(along, 0.06),
      this.ray,
    )
    if (!hit) return
    const i = this.cursor++ % marks
    const turn = new T.Quaternion()
      .setFromUnitVectors(this.point.set(0, 0, 1), hit.normal)
      .multiply(new T.Quaternion().setFromAxisAngle(this.point, Math.random() * 6.28))
    const size = 0.8 + Math.random() * 0.4
    this.spots[i].compose(
      hit.point.addScaledVector(hit.normal, 0.004),
      turn,
      new T.Vector3(size, size, size),
    )
    this.born[i] = now
    this.holes.setMatrixAt(i, this.spots[i])
    this.holes.instanceMatrix.needsUpdate = true
  }
  clear() {
    this.live.length = 0
    this.born.fill(-Infinity)
    this.matrix.makeScale(0, 0, 0)
    for (let i = 0; i < marks; i++) this.holes.setMatrixAt(i, this.matrix)
    this.holes.instanceMatrix.needsUpdate = true
  }
  update(eye: T.Vector3, now: number, cold: boolean) {
    const flown = (s: Streak) => ((now - (s.born ??= now)) / 1000) * speed,
      gone = (s: Streak) => Math.max(0, flown(s) - (s.own ? (hold / 1000) * speed : 0))
    this.live = this.live.filter((s) => gone(s) < s.dist)
    this.live.forEach((s, i) => {
      const tail = gone(s),
        tip = Math.min(s.dist, flown(s) + length)
      const put = (k: number, at: number, wide: number) => {
        this.point.copy(s.from).addScaledVector(s.along, at)
        // Turned to the eye, and never thinner than about a pixel. The tail has to keep some width,
        // because it is most of what shooters see of their own streaks.
        this.side.copy(eye).sub(this.point)
        const far = this.side.length()
        this.side.cross(s.along).normalize()
        this.point.addScaledVector(this.side, wide * Math.max(0.005, far * (s.own ? 0.0008 : 0.0012)))
        this.point.toArray(this.corners, i * 12 + k * 3)
      }
      put(0, tail, 0.4)
      put(1, tail, -0.4)
      put(2, tip, 1)
      put(3, tip, -1)
      for (const k of [0, 1]) this.tints.set(s.own ? [0.95, 0.6, 0.22] : [1, 0.62, 0.2], i * 12 + k * 3)
      for (const k of [2, 3]) this.tints.set(s.own ? [1, 0.84, 0.48] : [1, 0.92, 0.62], i * 12 + k * 3)
    })
    const { geometry } = this.lines
    geometry.setDrawRange(0, Math.max(1, this.live.length) * 6)
    if (this.live.length) geometry.attributes.position.needsUpdate = geometry.attributes.color.needsUpdate = true
    // Drawn once while empty as well, to prepare the shader.
    this.lines.visible = cold || this.live.length > 0
    let any = false
    for (let i = 0; i < marks; i++) {
      const left = this.born[i] + stay - now
      if (left === -Infinity) continue
      any = true
      if (left > shrink) continue
      const k = Math.max(0, left / shrink)
      this.holes.setMatrixAt(i, this.matrix.makeScale(k, k, k).premultiply(this.spots[i]))
      this.holes.instanceMatrix.needsUpdate = true
      if (!k) this.born[i] = -Infinity
    }
    this.holes.visible = cold || any
  }
}
