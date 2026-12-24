import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import armoryUrl from './armory.glb?url'
import serviceUrl from './service.glb?url'
import breacherUrl from './breacher.glb?url'
import nomadUrl from './nomad.glb?url'
import { loadCharacter, operator, type Character } from './operator.ts'
import { gripOf, palm } from './reload.ts'
import { shell } from './grenades.ts'

/** In the order of the weapons in the rules. The grenades after them are built in grenades.ts. */
const slots = ['AR30', 'K12', 'Talon']
/** The guns without their magazines, and the magazines, shown apart only while a hand holds one. */
type Apart = { bare: T.BufferGeometry; magazine: T.Mesh }
/** The rifle, the pistol and the knife of one character. */
type Kit = {
  url: string
  parts: Map<string, T.BufferGeometry>
  /** How far the left hand moves with the rifle's handguard and magazine, from where reload.ts puts it. */
  shift: T.Vector3
  /** The same for the hand of a remote player at rest, which holds the handguard further back. */
  rest: T.Vector3
  /** Fills a magazine that is hollow or only a base plate, for when it is out of the gun. */
  cores: ({ size: number[]; at: number[]; tilt: number } | null)[]
  finishes: T.MeshPhongMaterial[]
  remote: T.Mesh[]
  apart: Apart[]
}
const kit = (url: string, shift: number[], rest: number[], cores: Kit['cores']): Kit => ({
  url,
  parts: new Map(),
  shift: new T.Vector3().fromArray(shift),
  rest: new T.Vector3().fromArray(rest),
  cores,
  finishes: [],
  remote: [],
  apart: [],
})
const clip = { size: [0.024, 0.105, 0.044], at: [0, -0.09, 0.012], tilt: -0.26 }
const walnut = kit(armoryUrl, [0, 0, 0], [0, 0, 0], [
  { size: [0.03, 0.044, 0.058], at: [0, -0.058, -0.157], tilt: 0.25 },
  clip,
])
const service = kit(serviceUrl, [0, 0.016, 0.042], [0, 0.022, -0.05], [null, clip])
/** In the order of the characters in teams.ts. The hands in the walnut set serve both. */
const kits = [service, walnut]
const fabric = new T.MeshLambertMaterial({ vertexColors: true })
const steel = new T.MeshPhongMaterial({ color: 0x3a4149, specular: 0x33383c, shininess: 34 })

function geometry(name: string, { parts } = walnut) {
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
  walnut.parts.set(name, rest)
  return piece
}

/** Frees the parts that move in a reload. The models come with them joined to their neighbours. */
function loosen() {
  // The two arms lie on either side of a slanted plane. The palm becomes the origin of the left one.
  const [x, y, z] = palm
  walnut.parts.set('Left_Hand', cut('AR30_Hands', (x, _, z) => x + z / 2 < -0.09).translate(-x, -y, -z))
  // The top 4 cm of the walnut rifle's magazine belong to the receiver mesh.
  const top = cut('AR30', (_, y, z) => y < -0.031 && z > -0.2 && z < -0.119)
  walnut.parts.set('AR30_Mag', mergeGeometries([geometry('AR30_Mag'), top]))
}

async function load({ url, parts, finishes }: Kit) {
  const { scene } = await new GLTFLoader().loadAsync(url)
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
}
export async function loadArmory() {
  await Promise.all(kits.map(load))
  loosen()
  const grenades = [false, true].map((smoke) => new T.Mesh(held(smoke), fabric))
  // Each remote player uses a single draw call, sharing geometry between instances.
  for (const set of kits) {
    for (const [i, name] of slots.entries()) {
      geometry(name + '_Hands')
      const body = geometry(name, set),
        material = new T.MeshLambertMaterial({ map: set.finishes[i].map })
      const bare = i === 1 ? mergeGeometries([body, geometry('K12_Slide', set)]) : body
      const magazine = i === 2 ? undefined : geometry(name + '_Mag', set)
      set.remote[i] = new T.Mesh(magazine ? mergeGeometries([bare, magazine]) : bare, material)
      if (magazine) set.apart[i] = { bare, magazine: new T.Mesh(magazine, material) }
    }
    set.remote.push(...grenades)
  }
}

/** A grenade that shows over the fist around it. */
const held = (smoke: boolean) => shell(smoke).scale(1.18, 1.18, 1.18).translate(0, 0, -0.045)

const none = new T.Vector3()
/** Moves an object to a row of a track: X, Y, Z, pitch, yaw and roll. */
export function place(o: T.Object3D, [x, y, z, pitch, yaw, roll]: number[], shift = none) {
  o.position.set(x, y, z).add(shift)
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
  return { root, magazine: null, slide: null, arm, hand: null, hold: new T.Matrix4(), shift: none, load }
}
/** A weapon of a character with the hands around it, as its own player sees them. */
export function hands(slot: number, character: number) {
  if (slot > 2) return handful(slot === 4)
  const set = kits[character],
    shift = slot === 0 ? set.shift : none
  const name = slots[slot],
    root = new T.Group()
  const finish = set.finishes[slot]
  const magazine = slot === 2 ? null : new T.Mesh(geometry(name + '_Mag', set), finish)
  const filling = set.cores[slot]
  if (magazine && filling) {
    const { size, at, tilt } = filling
    const core = new T.Mesh(new T.BoxGeometry(...size), steel)
    core.position.fromArray(at)
    core.rotation.x = tilt
    magazine.add(core)
  }
  const hand = slot === 2 ? null : new T.Mesh(geometry('Left_Hand'), fabric)
  // Carries the magazine along with the hand that grips it.
  const hold = new T.Matrix4()
  if (hand) {
    place(hand, gripOf(slot), shift)
    hold.copy(hand.matrix).invert()
    root.add(hand)
  }
  const slide = slot === 1 ? new T.Mesh(geometry('K12_Slide', set), finish) : null
  root.add(new T.Mesh(geometry(name, set), finish), new T.Mesh(geometry(name + '_Hands'), fabric))
  if (magazine) root.add(magazine)
  if (slide) root.add(slide)
  const arm = slot === 2 ? new T.Mesh(geometry('Talon_Arm'), fabric) : null
  if (arm) {
    arm.position.copy(wrist)
    root.add(arm)
  }
  return { root, magazine, slide, arm, hand, hold, shift, load: null }
}
/** In the order of the list in teams.ts. */
let loaded: Character[] = []
export async function loadCharacters() {
  loaded = await Promise.all([breacherUrl, nomadUrl].map((url, i) => loadCharacter(url, kits[i].rest, kits[i].shift)))
}
export function soldier(character: number) {
  const { remote, apart } = kits[character]
  return operator(loaded[character], remote, apart)
}
