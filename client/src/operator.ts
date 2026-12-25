import * as T from 'three'
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { R } from './physics.ts'
import { strikePose, wind } from './melee.ts'
import { reloadPose, reloads } from './reload.ts'

const V = T.Vector3,
  Q = T.Quaternion
const up = new V(0, 1, 0),
  right = new V(1, 0, 0),
  forward = new V(0, 0, 1)
const pos = (o: T.Object3D) => o.getWorldPosition(new V())
const rot = (o: T.Object3D) => o.getWorldQuaternion(new Q())
const localRotation = (o: T.Object3D, q: T.Quaternion) => rot(o.parent!).invert().multiply(q)
function bone(o: T.Object3D, name: string) {
  const node = o.getObjectByName('mixamorig' + name)
  if (!node) throw new Error('Missing joint ' + name)
  return node
}

// Solve joints once in character space. The resulting local rotations are shared by every player.
function limb(
  a: T.Object3D,
  b: T.Object3D,
  c: T.Object3D,
  target: T.Vector3,
  pole: T.Vector3,
  end: T.Quaternion,
) {
  const start = pos(a),
    middle = pos(b),
    tip = pos(c)
  const l = start.distanceTo(middle),
    r = middle.distanceTo(tip)
  const axis = target.clone().sub(start).normalize()
  const d = T.MathUtils.clamp(start.distanceTo(target), Math.abs(l - r) + 0.001, l + r - 0.001)
  const along = (l * l - r * r + d * d) / (2 * d)
  const bend = pole.addScaledVector(axis, -pole.dot(axis)).normalize()
  const joint = start
    .clone()
    .addScaledVector(axis, along)
    .addScaledVector(bend, Math.sqrt(Math.max(0, l * l - along * along)))
  const aim = start.clone().addScaledVector(axis, d)
  function point(parent: T.Object3D, child: T.Object3D, to: T.Vector3) {
    const origin = pos(parent)
    const turn = new Q().setFromUnitVectors(
      pos(child).sub(origin).normalize(),
      to.clone().sub(origin).normalize(),
    )
    parent.quaternion.copy(localRotation(parent, turn.multiply(rot(parent))))
  }
  point(a, b, joint)
  point(b, c, aim)
  c.quaternion.copy(localRotation(c, end))
}

type Pose = Map<string, T.Quaternion>
/** A loaded model with the poses solved for its proportions. All its players share this. */
export type Character = {
  source: T.Group
  clips: T.AnimationClip[]
  scale: number
  grips: Pose[]
  mounts: T.Matrix4[]
  /** Where each gun's magazine sits in the left hand that holds it. */
  carries: T.Matrix4[]
  stances: Pose[]
  /** How far the character's rifle has its handguard, then its magazine, from where the poses expect them. */
  rest: T.Vector3
  shift: T.Vector3
}
type Triple = [number, number, number]
/** Where the knife and the free hand are at rest and in the strikes, in the order of melee.ts. */
const knifePoses: { twist: number; at: Triple; angle: Triple; guard: Triple }[] = [
  { twist: -0.16, at: [0.245, 1.215, -0.45], angle: [0.34, 0.3, -0.3], guard: [-0.13, 1.28, -0.2] },
  { twist: -0.5, at: [0.3, 1.24, -0.33], angle: [0.15, 0.2, -0.4], guard: [-0.1, 1.3, -0.27] },
  { twist: 0.42, at: [0.05, 1.36, -0.74], angle: [0.02, 0.05, -0.6], guard: [-0.2, 1.22, -0.12] },
  { twist: -0.55, at: [0.46, 1.48, -0.36], angle: [0.75, -0.35, -1], guard: [-0.1, 1.3, -0.26] },
  { twist: 0.5, at: [-0.14, 1.2, -0.54], angle: [0, 1.2, -1.35], guard: [-0.24, 1.18, -0.1] },
]
/**
 * Where the left wrist goes in a reload of each gun, in the order of reload.ts after the first.
 * The reach for the magazine is then corrected until the fist closes on it.
 */
const reaches: Triple[][] = [
  [[0.035, 1.19, -0.335], [-0.2, 1.02, -0.13], [0.035, 1.36, -0.2]],
  [[-0.035, 1.2, -0.395], [-0.2, 1.02, -0.13], [-0.04, 1.42, -0.34]],
]
/** The part of each magazine the fist holds, relative to the gun. */
const holds: Triple[] = [[0, -0.17, -0.21], [0, -0.155, 0.022]]
const jointNames = (o: T.Object3D) => o.name.replace('mixamorig', '')
/** The middle of a curled finger. */
const curled = (rig: T.Object3D, finger: string) =>
  [1, 2, 3].reduce((sum, j) => sum.add(pos(bone(rig, finger + j))), new V()).divideScalar(3)
/** Places the knife in the closed right hand: the handle runs through the curl of the fingers. */
function fist(rig: T.Object3D) {
  const index = curled(rig, 'RightHandIndex'),
    pinky = curled(rig, 'RightHandPinky')
  const fingers = pos(bone(rig, 'RightHandMiddle1')).sub(pos(bone(rig, 'RightHand'))).normalize()
  // The handle crosses the palm at a slant, so the blade leans from the knuckle row towards the fingers.
  const blade = index.clone().sub(pinky).normalize().addScaledVector(fingers, 0.5).normalize()
  const spine = fingers.negate().addScaledVector(blade, -fingers.dot(blade)).normalize()
  const back = blade.negate()
  return new T.Matrix4()
    .makeBasis(spine.clone().cross(back), spine, back)
    .setPosition(index.add(pinky).multiplyScalar(0.5))
}
/**
 * Solves the arms for a weapon. Entries of `grips` past the three slots are strikes with the knife,
 * then the reaches of the left hand in the reloads.
 */
function pose(
  { source, grips, mounts, carries, rest, shift }: Character,
  slot: number,
  knife = knifePoses[0],
  reach?: Triple,
) {
  const rig = clone(source),
    chest = bone(rig, 'Spine2'),
    head = bone(rig, 'Head')
  const headRest = rot(head)
  const twist = slot === 0 ? -0.49 : slot === 1 ? -0.16 : knife.twist
  chest.quaternion.copy(localRotation(chest, new Q().setFromAxisAngle(up, twist).multiply(rot(chest))))
  head.quaternion.copy(localRotation(head, headRest))
  const mount = [new V(0.115, 1.405, -0.253), new V(0.034, 1.425, -0.51), new V(...knife.at)][slot]
  const angle = slot === 2 ? new Q().setFromEuler(new T.Euler(...knife.angle)) : new Q()
  // The guns ride on the chest. The knife stays in the hand, which moves it through the strikes.
  if (slot < 2 && !reach) {
    chest.updateWorldMatrix(true, false)
    mounts.push(
      chest.matrixWorld
        .clone()
        .invert()
        .multiply(new T.Matrix4().compose(mount, angle, new V(1, 1, 1))),
    )
  }
  for (const side of ['Right', 'Left']) {
    const s = side === 'Right' ? 1 : -1
    const wrist = bone(rig, side + 'Hand')
    const target = (
      s > 0
        ? [
            new V(0.162, 1.315, -0.145),
            new V(0.088, 1.345, -0.398),
            // The knife places its own wrist below.
            mount.clone(),
          ]
        : reach
          ? [new V(...reach), new V(...reach)]
          : [new V(-0.012, 1.313, -0.389), new V(-0.037, 1.305, -0.365), new V(...knife.guard)]
    )[slot]
    if (s < 0 && slot === 0 && !reach) target.add(rest)
    // The bind pose has horizontal arms with the palms facing down.
    const roll = s < 0 && slot === 0 ? 2.24 : -s * 1.47
    const turn = new Q()
      .setFromAxisAngle(forward, roll)
      .multiply(new Q().setFromAxisAngle(up, (s * Math.PI) / 2))
    const neutralHand = bone(source, side + 'Hand')
    // The targets suit the hands of C2. A shorter palm moves its wrist closer to the grip.
    const palm = pos(bone(source, side + 'HandMiddle1')).sub(pos(neutralHand))
    const missing = (s > 0 ? 0.139 : 0.157) - palm.length()
    if (missing > 0.005) target.addScaledVector(palm.normalize().applyQuaternion(turn), missing)
    for (const finger of ['Index', 'Middle', 'Ring', 'Pinky']) {
      for (let j = 1; j <= 3; j++) {
        const knuckle = bone(rig, side + 'Hand' + finger + j)
        const curl = finger === 'Index' && slot < 2 && s > 0 ? 0.3 : j === 1 ? 0.78 : 0.92
        const axis = new V(0, 0, -s).applyQuaternion(
          rot(bone(source, side + 'Hand' + finger + j)).invert(),
        )
        knuckle.rotateOnAxis(axis, curl)
      }
    }
    const end = turn.multiply(rot(neutralHand))
    if (slot === 2 && s > 0) {
      const held = fist(rig)
      if (grips.length === slot) mounts.push(wrist.matrixWorld.clone().invert().multiply(held))
      // Carry the hand along with the knife to where the pose wants it.
      const grip = new Q().setFromRotationMatrix(held).invert()
      end.copy(angle).multiply(grip).multiply(rot(wrist))
      target.copy(pos(wrist)).applyMatrix4(held.invert()).applyQuaternion(angle).add(mount)
    }
    const bend = () =>
      limb(bone(rig, side + 'Arm'), bone(rig, side + 'ForeArm'), wrist, target, new V(s * 0.64, -1, 0.24), end)
    bend()
    if (s < 0 && reach && reach === reaches[slot][0]) {
      const middle = curled(rig, 'LeftHandIndex').add(curled(rig, 'LeftHandPinky')).multiplyScalar(0.5)
      target.add(mount).add(new V(...holds[slot])).sub(middle)
      if (slot === 0) target.add(shift)
      bend()
      carries.push(
        wrist.matrixWorld.clone().invert().multiply(new T.Matrix4().compose(mount, angle, new V(1, 1, 1))),
      )
    }
  }
  const pose: Pose = new Map()
  rig.traverse((o) => {
    if (o instanceof T.Bone && /Arm|Hand|Head$|Spine2/.test(o.name))
      pose.set(jointNames(o), o.quaternion.clone())
  })
  grips.push(pose)
}

function stance({ source, stances }: Character, crouch: boolean) {
  const rig = clone(source),
    pose: Pose = new Map()
  for (const side of ['Left', 'Right']) {
    const s = side === 'Left' ? -1 : 1
    const hip = bone(rig, side + 'UpLeg'),
      knee = bone(rig, side + 'Leg'),
      foot = bone(rig, side + 'Foot')
    const point = pos(foot)
    point.y += crouch ? R.height - R.duck : s === 1 ? 0.14 : 0.21
    point.z += crouch ? s * 0.133 : s * 0.1
    limb(hip, knee, foot, point, new V(s * 0.48, 0, -1), rot(foot))
    for (const part of [hip, knee, foot]) pose.set(jointNames(part), part.quaternion.clone())
  }
  stances.push(pose)
}

export async function loadCharacter(url: string, rest: T.Vector3, shift: T.Vector3): Promise<Character> {
  const asset = await new GLTFLoader().loadAsync(url)
  const source = asset.scene
  const body = source.getObjectByProperty('isSkinnedMesh', true) as T.SkinnedMesh
  const texture = (body.material as T.MeshStandardMaterial).map
  if (!texture) throw new Error('Missing texture in ' + url)
  body.material = new T.MeshPhongMaterial({ map: texture, shininess: 18, specular: 0x26262a })
  body.geometry.computeBoundingBox()
  // Models arrive in different units. Everyone stands as tall as the server's hull.
  const tall = body.geometry.boundingBox!.getSize(new V()).y,
    scale = R.height / tall
  // Conservative local bounds for all stances. Avoid skinning 12k vertices
  // on the CPU to compute bounds for each clone on first sight.
  body.boundingSphere = new T.Sphere(new V(0, tall * 0.5, 0), tall * 0.82)
  source.scale.setScalar(scale)
  source.rotation.y = Math.PI
  source.updateMatrixWorld(true)
  // Rotation clips only affect the legs. The server supplies player translation and aim.
  const clips = ['Walking', 'Running'].map((name) => {
    const clip = T.AnimationClip.findByName(asset.animations, name)
    if (!clip) throw new Error('Missing clip ' + name + ' in ' + url)
    const tracks = clip.tracks.filter((t) => /(Leg|Foot|ToeBase)\.quaternion$/.test(t.name))
    if (tracks.length < 6) throw new Error('Incomplete clip ' + name + ' in ' + url)
    return new T.AnimationClip(name, clip.duration, tracks)
  })
  const character: Character = { source, clips, scale, grips: [], mounts: [], carries: [], stances: [], rest, shift }
  for (let slot = 0; slot < 3; slot++) pose(character, slot)
  for (const strike of knifePoses.slice(1)) pose(character, 2, strike)
  for (const [slot, list] of reaches.entries()) for (const reach of list) pose(character, slot, undefined, reach)
  stance(character, true)
  stance(character, false)
  return character
}

const shadowGeometry = new T.CircleGeometry(0.48, 32)
const shadowCanvas = document.createElement('canvas')
shadowCanvas.width = shadowCanvas.height = 64
const pen = shadowCanvas.getContext('2d')!
const fade = pen.createRadialGradient(32, 32, 2, 32, 32, 32)
fade.addColorStop(0, 'rgba(0,0,0,0.64)')
fade.addColorStop(0.58, 'rgba(0,0,0,0.42)')
fade.addColorStop(1, 'rgba(0,0,0,0)')
pen.fillStyle = fade
pen.fillRect(0, 0, 64, 64)
const shadowMaterial = new T.MeshBasicMaterial({
  map: new T.CanvasTexture(shadowCanvas),
  depthWrite: false,
  transparent: true,
})
export function operator(
  { source, clips, scale, grips, mounts, carries, stances }: Character,
  weapons: T.Mesh[],
  apart: { bare: T.BufferGeometry; magazine: T.Mesh }[],
) {
  const root = new T.Group(),
    rig = clone(source)
  const hips = bone(rig, 'Hips'),
    spine = bone(rig, 'Spine'),
    chest = bone(rig, 'Spine2'),
    fist = bone(rig, 'RightHand')
  const baseY = hips.position.y,
    rest = spine.quaternion.clone()
  const pitchAxis = right.clone().applyQuaternion(rot(hips).invert())
  const mixer = new T.AnimationMixer(rig)
  const [walk, run] = clips.map((c) => mixer.clipAction(c).setEffectiveWeight(0).play())
  const shadow = new T.Mesh(shadowGeometry, shadowMaterial)
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = 0.014
  root.add(rig, shadow)
  const held = weapons.map((weapon, i) => {
    const w = weapon.clone()
    // The grenades are held like the knife.
    mounts[Math.min(i, 2)].decompose(w.position, w.quaternion, w.scale)
    ;(i >= 2 ? fist : chest).add(w)
    return w
  })
  const magazines = apart.map(({ magazine }, i) => {
    const m = magazine.clone()
    carries[i].decompose(m.position, m.quaternion, m.scale)
    m.visible = false
    bone(rig, 'LeftHand').add(m)
    return m
  })
  const bind = (p: Pose) => Array.from(p, ([name, q]) => ({ joint: bone(rig, name), q }))
  const arms = grips.map(bind),
    legs = stances.map(bind)
  // Restore the mixer output before adding an overlay. At rest Three skips
  // unchanged tracks, so a crouch or jump pose must never replace that output.
  const gait = legs[0].map(({ joint }) => ({ joint, rotation: joint.quaternion.clone() }))
  let selected = -1,
    velocity = 0,
    phase = 0,
    duck = 0
  /** How much of the flinch from a knife is left. */
  let hurt = 0
  function flinch() {
    hurt = 1
  }
  let striking = false,
    reloading = false,
    slash = false,
    clock = 0,
    /** Milliseconds until a hand that has thrown takes up another grenade. */
    empty = 0
  function strike(kind: boolean) {
    striking = true
    slash = kind
    clock = 0
  }
  function update(
    dt: number,
    speed: number,
    slot: number,
    pitch: number,
    crouched: boolean,
    ground: boolean,
    snap = false,
    reload = 0,
  ) {
    if (snap) {
      velocity = speed
      duck = crouched ? 1 : 0
      // Put the arms back in case the body was last seen in the middle of a strike.
      striking = false
      hurt = 0
      selected = -1
    }
    if (slot !== selected) {
      for (const { joint, q } of arms[Math.min(slot, 2)]) joint.quaternion.copy(q)
      held.forEach((w, i) => (w.visible = i === slot))
      selected = slot
      empty = 0
    }
    if (empty > 0 && (empty -= dt * 1000) <= 0) held[slot].visible = true
    if (striking) {
      clock += dt * 1000
      // A weapon change ends a strike early. Its own arms are already in place then.
      const step = slot >= 2 ? strikePose(slash, clock, slot) : undefined
      if (slot > 2 && clock > wind && held[slot].visible) {
        held[slot].visible = false
        // Longer than the change of weapon after the last grenade takes to arrive.
        empty = 700
      }
      if (step)
        arms[2 + step.from].forEach(({ joint, q }, i) =>
          joint.quaternion.slerpQuaternions(q, arms[2 + step.to][i].q, step.mix),
        )
      else {
        striking = false
        if (slot >= 2) for (const { joint, q } of arms[2]) joint.quaternion.copy(q)
      }
    }
    const step = reload && slot < 2 ? reloadPose(reloads[slot], reload) : undefined
    if (step) {
      const at = (i: number) => arms[i ? 2 + knifePoses.length + slot * 3 + i - 1 : slot]
      at(step.from).forEach(({ joint, q }, i) => joint.quaternion.slerpQuaternions(q, at(step.to)[i].q, step.mix))
    } else if (reloading) for (const { joint, q } of arms[Math.min(slot, 2)]) joint.quaternion.copy(q)
    if (step || reloading)
      magazines.forEach((m, i) => {
        const { take, seat } = reloads[i]
        m.visible = !!step && i === slot && reload > take && reload < seat
        held[i].geometry = m.visible ? apart[i].bare : weapons[i].geometry
      })
    reloading = !!step
    velocity += (speed - velocity) * Math.min(1, dt * 14)
    duck += ((crouched ? 1 : 0) - duck) * Math.min(1, dt * 21)
    const moving = Math.min(1, velocity / 1.2)
    const sprint = T.MathUtils.smoothstep(velocity, 2.5, 5)
    phase = (phase + (dt * velocity) / (1.55 + 1.65 * sprint)) % 1
    walk.time = phase * clips[0].duration
    run.time = phase * clips[1].duration
    walk.setEffectiveWeight(moving * (1 - sprint))
    run.setEffectiveWeight(moving * sprint)
    for (const { joint, rotation } of gait) joint.quaternion.copy(rotation)
    mixer.update(0)
    for (const { joint, rotation } of gait) rotation.copy(joint.quaternion)
    const stride = Math.sin(phase * Math.PI * 2)
    const lift = ground ? moving * (Math.abs(stride) * 0.04 - 0.022) : 0
    hips.position.y = baseY + (lift - duck * (R.height - R.duck)) / scale
    hurt = Math.max(0, hurt - dt / 0.3)
    const recoil = 0.24 * Math.sin(Math.PI * hurt ** 2)
    spine.quaternion.setFromAxisAngle(pitchAxis, pitch * 0.63 - duck * 0.09 + recoil).multiply(rest)
    if (!ground || duck > 0.001) {
      const blend = ground ? duck : 1
      for (const { joint, q } of legs[ground ? 0 : 1]) {
        joint.quaternion.slerp(q, blend)
        if (ground && joint.name.endsWith('UpLeg'))
          joint.rotateX((joint.name.includes('Left') ? 1 : -1) * stride * moving * 0.18 * duck)
      }
    }
    shadow.visible = ground
  }
  /** Turns a point on the gun in hand into its place in the world. */
  const locate = (slot: number, point: T.Vector3) => held[slot].localToWorld(point)
  return { root, update, strike, flinch, locate, died: 0, life: -1 }
}
