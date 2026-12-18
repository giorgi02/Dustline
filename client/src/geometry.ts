import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
export const stone = 0xffe1ae,
  metal = 0x30353a,
  black = 0x191d20,
  brass = 0xdd8a2b
export class Batch {
  parts: T.BufferGeometry[] = []
  put(g: T.BufferGeometry, col: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    const c = new T.Color(col)
    const colors = new Float32Array(g.attributes.position.count * 3)
    for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i)
    g.setAttribute('color', new T.BufferAttribute(colors, 3))
    g.applyMatrix4(
      new T.Matrix4().makeRotationFromEuler(new T.Euler(rx, ry, rz, 'YXZ')).setPosition(x, y, z),
    )
    this.parts.push(g)
  }
  box(
    col: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rx = 0,
    ry = 0,
    rz = 0,
    tile = 0,
  ) {
    const g = new T.BoxGeometry(w, h, d)
    if (tile) {
      const uv = g.attributes.uv
      for (let i = 0; i < 24; i++) {
        const a = i < 8 ? d : w,
          b = i >= 8 && i < 16 ? d : h
        uv.setXY(i, (uv.getX(i) * a) / tile, (uv.getY(i) * b) / tile)
      }
    }
    this.put(g, col, x, y, z, rx, ry, rz)
  }
  cylinder(
    col: number,
    x: number,
    y: number,
    z: number,
    r: number,
    b: number,
    h: number,
    sides = 10,
    rx = 0,
    rz = 0,
  ) {
    this.put(new T.CylinderGeometry(r, b, h, sides), col, x, y, z, rx, 0, rz)
  }
  add(parent: T.Object3D, map: T.Texture | null = null, shadow = true) {
    const geo = mergeGeometries(this.parts)
    const m = new T.Mesh(geo, new T.MeshLambertMaterial({ map, vertexColors: true }))
    m.castShadow = shadow
    m.receiveShadow = shadow
    parent.add(m)
    this.parts = []
    return m
  }
}
export function lights(scene: T.Scene, intensity = 2.05) {
  scene.add(new T.HemisphereLight(0xfff9f2, 0xe8b998, 1.72))
  const sun = new T.DirectionalLight(0xffebca, intensity)
  sun.position.set(-24, 36, 16)
  scene.add(sun)
  return sun
}
