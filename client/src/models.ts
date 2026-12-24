import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import armoryUrl from './armory.glb?url'
import breacherUrl from './breacher.glb?url'
import nomadUrl from './nomad.glb?url'
import { loadCharacter, operator, type Character } from './operator.ts'
import { gripOf, palm } from './reload.ts'
import { shell } from './grenades.ts'

/** In the order of the weapons in the rules. The grenades after them are built in grenades.ts. */
const slots = ['AR30', 'K12', 'Talon']
const parts = new Map<string, T.BufferGeometry>()
const remoteWeapons: T.Mesh[] = []
/** The guns without their magazines, and the magazines, shown apart only while a hand holds one. */
const remoteReloads: { bare: T.BufferGeometry; magazine: T.Mesh }[] = []
const finishes: T.MeshPhongMaterial[] = []
const fabric = new T.MeshLambertMaterial({ vertexColors: true })
const steel = new T.MeshPhongMaterial({ color: 0x3a4149, specular: 0x33383c, shininess: 34 })

function geometry(name: string) {
  const geo = parts.get(name)
  if (!geo) throw new Error('Missing Blender mesh ' + name)
  return geo
}

/** Cuts a mesh in two and returns the triangles whose centre passes the test. The mesh keeps the rest. */
function cut(name: string, test: (x: number, y: number, z: number) => boolean) {
  const whole = geometry(name),
    index = whole.getIndex()!,
    at = whole.getAttribute('position')
  const taken: number[] = [],
    left: number[] = []
  for (let i = 0; i < index.count; i += 3) {
    const corners = [0, 1, 2].map((k) => index.getX(i + k))
    const centre = (axis: number) => corners.reduce((sum, c) => sum + at.getComponent(c, axis), 0) / 3
    ;(test(centre(0), centre(1), centre(2)) ? taken : left).push(...corners)
  }
  const [piece, rest] = [taken, left].map((list) => {
    const geo = whole.clone()
    geo.setIndex(list)
    return geo
  })
  parts.set(name, rest)
  return piece
}

/** Frees the parts that move in a reload. The models come with them joined to their neighbours. */
function loosen() {
  // The two arms lie on either side of a slanted plane. The palm becomes the origin of the left one.
  const [x, y, z] = palm
  parts.set('Left_Hand', cut('AR30_Hands', (x, _, z) => x + z / 2 < -0.09).translate(-x, -y, -z))
  // The top 4 cm of the rifle's magazine belong to the receiver mesh.
  const top = cut('AR30', (_, y, z) => y < -0.031 && z > -0.2 && z < -0.119)
  parts.set('AR30_Mag', mergeGeometries([geometry('AR30_Mag'), top]))
}
/** Fills a magazine that is hollow or only a base plate, for when it is out of the gun. */
const cores = [
  { size: [0.03, 0.044, 0.058], at: [0, -0.058, -0.157], tilt: 0.25 },
  { size: [0.024, 0.105, 0.044], at: [0, -0.09, 0.012], tilt: -0.26 },
]

export async function loadArmory() {
  const { scene } = await new GLTFLoader().loadAsync(armoryUrl)
  scene.traverse((obj) => {
    if (!(obj instanceof T.Mesh)) return
    parts.set(obj.name, obj.geometry)
    const i = slots.indexOf(obj.name)
    if (i < 0) return
    const map = obj.material.map as T.Texture
    if (!map) throw new Error('Missing weapon texture ' + obj.name)
    map.anisotropy = 4
    finishes[i] = new T.MeshPhongMaterial({
      map,
      specular: i === 2 ? 0x657179 : 0x33383c,
      shininess: i === 2 ? 20 : 34,
    })
  })
  loosen()
  // Each remote player uses a single draw call, sharing geometry between instances.
  for (const [i, name] of slots.entries()) {
    geometry(name + '_Hands')
    const material = new T.MeshLambertMaterial({ map: finishes[i].map })
    const bare = i === 1 ? mergeGeometries([geometry(name), geometry('K12_Slide')]) : geometry(name)
    const magazine = i === 2 ? undefined : geometry(name + '_Mag')
    remoteWeapons[i] = new T.Mesh(magazine ? mergeGeometries([bare, magazine]) : bare, material)
    if (magazine) remoteReloads[i] = { bare, magazine: new T.Mesh(magazine, material) }
  }
  for (const smoke of [false, true]) remoteWeapons.push(new T.Mesh(held(smoke), fabric))
}

/** A grenade that shows over the fist around it. */
const held = (smoke: boolean) => shell(smoke).scale(1.18, 1.18, 1.18).translate(0, 0, -0.045)

/** Moves an object to a row of a track: X, Y, Z, pitch, yaw and roll. */
export function place(o: T.Object3D, [x, y, z, pitch, yaw, roll]: number[]) {
  o.position.set(x, y, z)
  o.rotation.set(pitch, yaw, roll)
  o.updateMatrix()
}
/** Where the Blender script puts the wrist of the knife hand. */
const wrist = new T.Vector3(0.033, -0.007, 0.066)
/** A grenade in the hand that otherwise holds the knife. */
function handful(smoke: boolean) {
  const root = new T.Group(),
    load = new T.Mesh(held(smoke), fabric),
    arm = new T.Mesh(geometry('Talon_Arm'), fabric)
  arm.position.copy(wrist)
  root.add(load, new T.Mesh(geometry('Talon_Hands'), fabric), arm)
  return { root, magazine: null, slide: null, arm, hand: null, hold: new T.Matrix4(), load }
}
export function hands(slot: number) {
  if (slot > 2) return handful(slot === 4)
  const name = slots[slot],
    root = new T.Group()
  const finish = finishes[slot]
  const magazine = slot === 2 ? null : new T.Mesh(geometry(name + '_Mag'), finish)
  if (magazine) {
    const { size, at, tilt } = cores[slot]
    const core = new T.Mesh(new T.BoxGeometry(...size), steel)
    core.position.fromArray(at)
    core.rotation.x = tilt
    magazine.add(core)
  }
  const hand = slot === 2 ? null : new T.Mesh(geometry('Left_Hand'), fabric)
  // Carries the magazine along with the hand that grips it.
  const hold = new T.Matrix4()
  if (hand) {
    place(hand, gripOf(slot))
    hold.copy(hand.matrix).invert()
    root.add(hand)
  }
  const slide = slot === 1 ? new T.Mesh(geometry('K12_Slide'), finish) : null
  root.add(new T.Mesh(geometry(name), finish), new T.Mesh(geometry(name + '_Hands'), fabric))
  if (magazine) root.add(magazine)
  if (slide) root.add(slide)
  const arm = slot === 2 ? new T.Mesh(geometry('Talon_Arm'), fabric) : null
  if (arm) {
    arm.position.copy(wrist)
    root.add(arm)
  }
  return { root, magazine, slide, arm, hand, hold, load: null }
}
/** In the order of the list in teams.ts. */
let loaded: Character[] = []
export async function loadCharacters() {
  loaded = await Promise.all([breacherUrl, nomadUrl].map(loadCharacter))
}
export function soldier(character: number) {
  return operator(loaded[character], remoteWeapons, remoteReloads)
}
