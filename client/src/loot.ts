import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Batch, brass, metal } from './geometry.ts'
import { shell } from './grenades.ts'
import { R } from './physics.ts'
import type { Loot } from './protocol.ts'

/** An open ammunition box with rounds in it. */
function box() {
  const b = new Batch()
  b.box(0x4c5a35, 0, 0.075, 0, 0.3, 0.15, 0.17)
  b.box(0x2f3922, 0, 0.152, 0, 0.27, 0.006, 0.14)
  b.box(0x5b6b40, 0, 0.2, -0.1, 0.3, 0.1, 0.012, -0.35)
  for (const x of [-0.153, 0.153]) b.box(metal, x, 0.1, 0, 0.008, 0.02, 0.09)
  for (let i = 0; i < 7; i++) b.cylinder(brass, -0.105 + i * 0.035, 0.165, 0, 0.012, 0.012, 0.09, 8, Math.PI / 2)
  return mergeGeometries(b.parts)
}
type Pile = { root: T.Group; parts: T.Mesh[]; ring: T.Mesh; due: number }
/** What eliminated players left behind. Piles are kept for the next ones. */
export class Piles {
  root = new T.Group()
  private shapes = [box(), shell(false).scale(1.7, 1.7, 1.7), shell(true).scale(1.7, 1.7, 1.7)]
  private paint = new T.MeshLambertMaterial({ vertexColors: true })
  private hoop = new T.RingGeometry(0.4, 0.46, 32).rotateX(-Math.PI / 2)
  private glow = new T.MeshBasicMaterial({ color: 0xffc039, transparent: true, opacity: 0.7, depthWrite: false })
  private live = new Map<number, Pile>()
  private spare: Pile[] = []
  private pile(): Pile {
    const root = new T.Group()
    const parts = this.shapes.map((shape) => new T.Mesh(shape, this.paint)),
      ring = new T.Mesh(this.hoop, this.glow)
    parts[1].position.set(0.24, 0.055, 0.08)
    parts[1].rotation.y = 0.7
    parts[2].position.set(-0.22, 0.05, 0.12)
    parts[2].rotation.y = -0.5
    ring.position.y = 0.02
    root.add(...parts, ring)
    this.root.add(root)
    return { root, parts, ring, due: 0 }
  }
  update(loot: Loot[], now: number) {
    for (const [id, pile] of this.live)
      if (!loot.some((l) => l.id === id)) {
        pile.root.visible = false
        this.spare.push(pile)
        this.live.delete(id)
      }
    for (const l of loot) {
      let pile = this.live.get(l.id)
      if (!pile) {
        this.live.set(l.id, (pile = this.spare.pop() ?? this.pile()))
        pile.due = now + (R.loot.time * 1000) / R.hz
        pile.root.position.fromArray(l.p)
        pile.root.rotation.y = l.id
      }
      ;[l.ammo, l.frag > 0, l.smoke > 0].forEach((there, i) => (pile.parts[i].visible = there))
      pile.ring.scale.setScalar(1 + Math.sin(now * 0.006) * 0.06)
      // It blinks before it goes.
      pile.root.visible = pile.due - now > 1200 || Math.floor(now / 110) % 2 === 0
    }
  }
}
