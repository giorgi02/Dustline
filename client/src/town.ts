import * as T from 'three'
import { maps, type Box, type Level } from './physics.ts'
import { Batch, stone, lights } from './geometry.ts'
let seed = 1788
const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
function texture(kind: string) {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#eeeeee'
  ctx.fillRect(0, 0, 512, 512)
  if (kind === 'block' || kind === 'sand') {
    const w = kind === 'sand' ? 128 : 96,
      h = kind === 'sand' ? 128 : 48
    for (let y = 0; y < 512; y += h) {
      for (let x = (y / h) % 2 ? -w / 2 : 0; x < 512; x += w) {
        ctx.fillStyle = 'rgba(28,18,10,' + (0.04 + rand() * 0.11) + ')'
        ctx.fillRect(x, y, w, h)
        ctx.fillStyle = kind === 'block' ? '#aaa29b' : '#cec9bd'
        ctx.fillRect(x, y, w, 2)
        ctx.fillRect(x, y, 2, h)
        ctx.fillStyle = '#f6f5f0'
        ctx.fillRect(x + 2, y + 2, w - 2, 2)
      }
    }
  }
  for (let i = 0; i < 40000; i++) {
    ctx.fillStyle = 'rgba(65,46,24,' + rand() * 0.065 + ')'
    const s = 1 + rand() ** 8 * 15
    ctx.fillRect(rand() * 512, rand() * 512, s, kind === 'wood' ? rand() * 80 : s * 0.7)
  }
  if (kind === 'wood')
    for (let x = 0; x < 512; x += 64) {
      ctx.fillStyle = '#61524a'
      ctx.fillRect(x, 0, 4, 512)
    }
  const im = ctx.getImageData(0, 0, 512, 512)
  for (let i = 0; i < im.data.length; i += 4) {
    const n = (rand() + rand() - 1) * 35
    for (let k = 0; k < 3; k++) im.data[i + k] += n
  }
  ctx.putImageData(im, 0, 0)
  const t = new T.CanvasTexture(c)
  t.wrapS = t.wrapT = T.RepeatWrapping
  t.colorSpace = T.SRGBColorSpace
  t.anisotropy = 4
  return t
}
/** Sun, sky and fog are shared. Each map's geometry is built on first use and kept. */
export function town(scene: T.Scene) {
  const sun = lights(scene, 2.32)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.00045
  scene.fog = new T.FogExp2(0xffe1bb, 0.0115)
  const sky = new T.Mesh(
    new T.SphereGeometry(100, 32, 20),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      vertexShader:
        'varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:
        'varying vec3 v;void main(){vec3 d=normalize(v);float a=max(dot(d,normalize(vec3(-.65,.64,.45))),0.);gl_FragColor=vec4(mix(vec3(1.,.872,.68),vec3(.27,.63,.82),smoothstep(-.1,.76,d.y))+vec3(.65,.5,.29)*pow(a,26.),1.);}',
    }),
  )
  scene.add(sky)
  const built: T.Group[] = []
  let shown: T.Group | undefined
  const ready = (index: number) => (built[index] ??= build(maps[index]))
  function show(index: number) {
    shown?.removeFromParent()
    scene.add((shown = ready(index)))
    // The shadow frustum grows with the map. Sirocco is the reference size.
    const [hx, hz] = maps[index].size,
      k = Math.max(hx / 24, hz / 22)
    sun.position.set(-24 * k, 36 * k, 16 * k)
    Object.assign(sun.shadow.camera, {
      left: -36 * k,
      right: 36 * k,
      top: 34 * k,
      bottom: -34 * k,
      near: 1,
      far: 96 * k,
    })
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.normalBias = 0.035 * k
  }
  return { sun, sky, ready, show }
}
function build(level: Level) {
  // The same seed every time, so a map looks the same whenever it is built.
  seed = 1788
  const scene = new T.Group(),
    boxes = level.boxes,
    [hx, hz] = level.size,
    houses = boxes.filter((b) => b[0] === 'house')
  // True when another house stands against most of a wall, where doors and windows would be buried.
  // The wall faces along axis 0 (X) or 2 (Z), point lies just outside it, lo to hi is its width.
  const buried = (self: Box, axis: 0 | 2, point: number, lo: number, hi: number) =>
    houses.some(
      (o) =>
        o !== self &&
        o[5] >= 4.9 &&
        (o[1 + axis] as number) < point &&
        point < (o[4 + axis] as number) &&
        Math.min(hi, o[6 - axis] as number) - Math.max(lo, o[3 - axis] as number) >= 0.8 * (hi - lo),
    )
  const floor = new Batch(),
    brick = new Batch(),
    wall = new Batch(),
    wood = new Batch(),
    deco = new Batch()
  floor.box(0xffdaa0, 0, -0.11, 0, hx * 2 + 4, 0.22, hz * 2 + 4, 0, 0, 0, 5)
  floor.add(scene, texture('sand'))
  const trim = 0xeec797,
    brown = 0x664430,
    teal = 0x326965,
    ink = 0x392c2b,
    red = 0xbb4126
  function facade(x: number, z: number, angle: number, width: number, h: number) {
    const cos = Math.cos(angle),
      sin = Math.sin(angle)
    function detail(
      col: number,
      u: number,
      y: number,
      v: number,
      w: number,
      h: number,
      d: number,
      rx = 0,
      rz = 0,
    ) {
      deco.box(col, x + cos * u + sin * v, y, z - sin * u + cos * v, w, h, d, rx, angle, rz)
    }
    const n = Math.max(1, Math.floor(width / 3.35))
    for (let j = 0; j < n; j++) {
      const u = width * ((j + 0.5) / n - 0.5)
      const color = rand() > 0.4 ? teal : 0x694536
      if (j === Math.floor(n / 2) && width > 4) {
        detail(0xb38359, u, 1.29, 0.015, 1.95, 2.58, 0.045)
        detail(ink, u, 1.19, 0.045, 1.63, 2.38, 0.04)
        for (let i = 0; i < 10; i++) detail(color, u + (i - 4.5) * 0.154, 1.15, 0.07, 0.143, 2.3, 0.025)
        for (const y of [0.33, 1.89]) detail(ink, u, y, 0.085, 1.54, 0.092, 0.024)
        detail(trim, u, 2.59, 0.08, 2.25, 0.17, 0.24)
        for (const g of [-1, 1]) detail(0xcd9645, u + g * 0.145, 1.11, 0.11, 0.055, 0.2, 0.03)
        if (h > 4.7 && rand() > 0.35) {
          for (let k = 0; k < 10; k++)
            detail(k % 2 ? 0xe7ce9e : red, u + (k - 4.5) * 0.316, 2.86, 0.65, 0.316, 0.07, 1.48, 0.28)
          // 2 cm wider than the awning so its ends do not share a plane with the outer stripes.
          detail(red, u, 2.55, 1.34, 3.18, 0.2, 0.055)
        }
      }
      if (h >= 4.7) {
        const y = h > 5.1 ? 3.96 : 3.55
        detail(trim, u, y, 0.042, 1.38, 1.66, 0.09)
        detail(0x261f1b, u, y, 0.096, 1.13, 1.41, 0.035)
        if (rand() > 0.37) {
          for (let a = 0; a < 8; a++)
            detail(color, u, y - 0.57 + a * 0.164, 0.122, 1.07, 0.13, 0.04, 0.16)
          detail(brown, u, y, 0.16, 0.064, 1.38, 0.054)
        } else {
          for (let a = -2; a <= 2; a++) detail(brown, u + a * 0.19, y, 0.149, 0.045, 1.4, 0.04)
          detail(brown, u, y, 0.16, 1.1, 0.05, 0.06)
        }
        detail(trim, u, y - 0.81, 0.1, 1.62, 0.15, 0.31)
        if (rand() < 0.21) {
          detail(red, u, y - 0.95, 0.275, 1.1, 1.28, 0.036)
          for (const dy of [-0.53, -0.4, 0.4, 0.53])
            detail(stone, u, y - 0.95 + dy, 0.3, 1.09, 0.056, 0.02)
          detail(0x6b2920, u, y - 0.95, 0.3, 0.46, 0.46, 0.021, 0, Math.PI / 4)
          detail(stone, u, y - 0.95, 0.32, 0.23, 0.23, 0.021, 0, Math.PI / 4)
        }
      }
    }
  }
  for (const box of boxes) {
    const [tag, x, y, z, a, b, c] = box
    const X = (x + a) / 2,
      Y = (y + b) / 2,
      Z = (z + c) / 2,
      w = a - x,
      h = b - y,
      d = c - z
    if (tag === 'crate') {
      wood.box(0xbc804a, X, Y, Z, w, h, d, 0, 0, 0, 1.5)
      for (const side of [-1, 1]) {
        for (const up of [-1, 1]) {
          deco.box(0x85532e, X, Y + up * (h / 2 - 0.09), Z + (side * d) / 2, w, 0.17, 0.07)
          deco.box(0x85532e, X + (side * w) / 2, Y + up * (h / 2 - 0.09), Z, 0.07, 0.17, d)
          // Posts stop 1 cm under the lid. Flush with it they would share its plane and z-fight.
          deco.box(
            0x99623a,
            X + side * (w / 2 - 0.08),
            Y - 0.005,
            Z + up * (d / 2 - 0.08),
            0.202,
            h - 0.01,
            0.202,
          )
          deco.box(
            0x544336,
            X + side * (w / 2 - 0.08),
            Y + up * (h / 2 - 0.12),
            Z,
            0.206,
            0.05,
            d + 0.05,
          )
        }
        deco.box(0x9e6738, X, Y, Z + (side * d) / 2, w * 1.15, 0.14, 0.075, 0, 0, 0.785)
        deco.box(0x9e6738, X + (side * w) / 2, Y, Z, 0.075, 0.14, d * 1.15, 0.785)
      }
    } else if (tag === 'house' || tag === 'tower') {
      wall.box(
        [0xffdfab, 0xeda96e, 0xffca8c, 0xffedc8, 0xeaba81][Math.floor(rand() * 5)],
        X,
        Y,
        Z,
        w,
        h,
        d,
        0,
        0,
        0,
        3.6,
      )
      brick.box(0xd7a471, X, y + 0.35, Z, w + 0.021, 0.7, d + 0.021, 0, 0, 0, 3.6)
      deco.box(trim, X, b - 0.16, Z, w + 0.23, 0.23, d + 0.23)
      deco.box(brown, X, b - 0.36, Z, w + 0.08, 0.075, d + 0.08)
      if (y === 0) {
        if (c < hz && !buried(box, 2, c + 0.05, x, a)) facade(X, c, 0, w, h)
        if (z > -hz && !buried(box, 2, z - 0.05, x, a)) facade(X, z, Math.PI, w, h)
        if (a < hx && !buried(box, 0, a + 0.05, z, c)) facade(a, Z, Math.PI / 2, d, h)
        if (x > -hx && !buried(box, 0, x - 0.05, z, c)) facade(x, Z, -Math.PI / 2, d, h)
      }
      // Merlons sink 5 cm into the roof, so they sit 1 cm inside the wall face instead of sharing its plane.
      for (let k = x + 0.32; k < a; k += 1.3)
        for (const s of [z + 0.2, c - 0.2]) deco.box(trim, k, b + 0.19, s, 0.62, 0.48, 0.38)
      if (tag === 'tower') {
        deco.cylinder(teal, X, b + 0.15, Z, 1.72, 1.81, 0.42, 16)
        deco.put(
          new T.SphereGeometry(1.56, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2),
          0x35938a,
          X,
          b + 0.31,
          Z,
        )
        deco.cylinder(0xf8af4e, X, b + 2, Z, 0.04, 0.21, 1.05)
      }
    } else {
      // Only one surface may lie at y = b or the two z-fight. A cap's top face is that surface, so the
      // body stops inside the cap. A deck keeps its paving on top and wears the cap as a rim 2 cm lower.
      const cap = tag !== 'step' && tag !== 'vault',
        deck = tag === 'deck',
        top = cap && !deck ? b - 0.09 : b
      brick.box(tag === 'pillar' ? teal : 0xf2c892, X, (y + top) / 2, Z, w, top - y, d, 0, 0, 0, 3.7)
      if (cap)
        deco.box(tag === 'well' ? teal : stone, X, b - (deck ? 0.11 : 0.09), Z, w + 0.11, 0.18, d + 0.11)
      if (tag === 'pillar') {
        for (const y of [1.3, 2.95, 3.24]) deco.box(trim, X, y, Z, 1.32, 0.16, 1.32)
        deco.cylinder(0xb67838, X, b + 0.3, Z, 0.32, 0.52, 0.65, 8)
      }
      if (tag === 'arch') {
        for (const side of [z - 0.04, c + 0.04]) {
          for (let j = 0; j < 17; j++) {
            const t = ((j + 0.5) * Math.PI) / 17
            deco.box(
              j % 2 ? stone : 0xe2ae70,
              X + 2.51 * Math.cos(t),
              2.59 + 1.93 * Math.sin(t),
              side,
              0.54,
              0.46,
              0.14 + (j % 2) * 0.018,
              0,
              0,
              t,
            )
          }
          for (const s of [-1, 1]) deco.box(trim, X + s * 2.56, 1.36, side, 0.5, 2.72, 0.18)
        }
      }
    }
  }
  // Exterior skyline and date palms
  for (let i = 0; i < level.skyline[1]; i++) {
    const a = i * 2.4,
      r = level.skyline[0] + rand() * 13,
      h = 6 + rand() * 12,
      x = Math.cos(a) * r,
      z = Math.sin(a) * r
    wall.box(0xe4b880, x, h / 2, z, 7, h, 7, 0, 0, 0, 4)
    deco.box(stone, x, h, z, 7.4, 0.4, 7.4)
    if (i % 4 === 0) deco.cylinder(0xba7a45, x, h + 2, z, 0.1, 2.5, 4, 8)
  }
  for (const [x, z, h] of level.palms) {
    deco.cylinder(brown, x, h / 2, z, 0.19, 0.34, h)
    for (let j = 0; j < 14; j++) {
      const t = j * 2.4,
        rise = 0.35 + rand()
      for (let k = 0; k < 6; k++) {
        const r = (k + 0.5) * 0.6,
          dy = rise - 0.44 * r
        deco.box(
          j % 3 ? 0x54642e : 0x768235,
          x + r * Math.sin(t),
          h + r * rise - 0.22 * r * r,
          z + r * Math.cos(t),
          0.14 + 0.64 * Math.sin(k * 0.62),
          0.06,
          0.75 * Math.hypot(1, dy),
          -Math.atan(dy),
          t,
        )
      }
    }
  }
  for (const [x, z, a, b] of level.wires) {
    for (const k of [0, 1]) {
      const curve = new T.CatmullRomCurve3([
        new T.Vector3(x, 6, z),
        new T.Vector3((x + a) / 2, 4.65 + k * 0.38, (z + b) / 2),
        new T.Vector3(a, 5.6, b),
      ])
      deco.put(new T.TubeGeometry(curve, 18, 0.018, 4, false), ink, 0, 0, 0)
    }
  }
  wall.add(scene, texture('stucco'))
  wood.add(scene, texture('wood'))
  brick.add(scene, texture('block'))
  deco.add(scene)
  return scene
}
