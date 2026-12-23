import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import armoryUrl from './armory.glb?url'
import breacherUrl from './breacher.glb?url'
import nomadUrl from './nomad.glb?url'
import { loadCharacter, operator, type Character } from './operator.ts'

const slots = ['AR30', 'K12', 'Talon']
const parts = new Map<string, T.BufferGeometry>()
const remoteWeapons: T.Mesh[] = []
const finishes: T.MeshPhongMaterial[] = []
const fabric = new T.MeshLambertMaterial({ vertexColors: true })

function geometry(name: string) {
  const geo = parts.get(name)
  if (!geo) throw new Error('Missing Blender mesh ' + name)
  return geo
}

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
  // Each remote player uses a single draw call, sharing geometry between instances.
  for (const [i, name] of slots.entries()) {
    geometry(name + '_Hands')
    const pieces = [geometry(name)]
    if (i !== 2) pieces.push(geometry(name + '_Mag'))
    if (i === 1) pieces.push(geometry('K12_Slide'))
    const merged = pieces.length === 1 ? pieces[0] : mergeGeometries(pieces)
    remoteWeapons[i] = new T.Mesh(merged, new T.MeshLambertMaterial({ map: finishes[i].map }))
  }
}

/** Where the Blender script puts the wrist of the knife hand. */
const wrist = new T.Vector3(0.033, -0.007, 0.066)
export function hands(slot: number) {
  const name = slots[slot],
    root = new T.Group()
  const finish = finishes[slot]
  const magazine = slot === 2 ? null : new T.Mesh(geometry(name + '_Mag'), finish)
  const slide = slot === 1 ? new T.Mesh(geometry('K12_Slide'), finish) : null
  root.add(new T.Mesh(geometry(name), finish), new T.Mesh(geometry(name + '_Hands'), fabric))
  if (magazine) root.add(magazine)
  if (slide) root.add(slide)
  const arm = slot === 2 ? new T.Mesh(geometry('Talon_Arm'), fabric) : null
  if (arm) {
    arm.position.copy(wrist)
    root.add(arm)
  }
  return { root, magazine, slide, arm }
}
/** In the order of the list in teams.ts. */
let loaded: Character[] = []
export async function loadCharacters() {
  loaded = await Promise.all([breacherUrl, nomadUrl].map(loadCharacter))
}
export function soldier(character: number) {
  return operator(loaded[character], remoteWeapons)
}
