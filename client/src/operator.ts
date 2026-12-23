import * as T from 'three'
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { R } from './physics.ts'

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
  stances: Pose[]
}
const jointNames = (o: T.Object3D) => o.name.replace('mixamorig', '')
function pose({ source, grips, mounts }: Character, slot: number) {
  const rig = clone(source),
    chest = bone(rig, 'Spine2'),
    head = bone(rig, 'Head')
  const headRest = rot(head)
  const twist = slot === 0 ? -0.49 : -0.16
  chest.quaternion.copy(localRotation(chest, new Q().setFromAxisAngle(up, twist).multiply(rot(chest))))
  head.quaternion.copy(localRotation(head, headRest))
  const mount = [new V(0.115, 1.405, -0.253), new V(0.034, 1.425, -0.51), new V(0.274, 1.206, -0.462)][
    slot
  ]
  const angle = slot === 2 ? new Q().setFromEuler(new T.Euler(0.23, 0.32, -0.38)) : new Q()
  chest.updateWorldMatrix(true, false)
  mounts.push(
    chest.matrixWorld
      .clone()
      .invert()
      .multiply(new T.Matrix4().compose(mount, angle, new V(1, 1, 1))),
  )
  for (const side of ['Right', 'Left']) {
    const s = side === 'Right' ? 1 : -1
    const wrist = bone(rig, side + 'Hand')
    const target = (
      s > 0
        ? [new V(0.162, 1.315, -0.145), new V(0.088, 1.345, -0.398), new V(0.3, 1.19, -0.339)]
        : [new V(-0.012, 1.313, -0.389), new V(-0.037, 1.305, -0.365), new V(-0.27, 1.201, -0.272)]
    )[slot]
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
    limb(
      bone(rig, side + 'Arm'),
      bone(rig, side + 'ForeArm'),
      wrist,
      target,
      new V(s * 0.64, -1, 0.24),
      turn.multiply(rot(neutralHand)),
    )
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

export async function loadCharacter(url: string): Promise<Character> {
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
  const character: Character = { source, clips, scale, grips: [], mounts: [], stances: [] }
  for (let slot = 0; slot < 3; slot++) pose(character, slot)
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
export function operator({ source, clips, scale, grips, mounts, stances }: Character, weapons: T.Mesh[]) {
  const root = new T.Group(),
    rig = clone(source)
  const hips = bone(rig, 'Hips'),
    spine = bone(rig, 'Spine'),
    chest = bone(rig, 'Spine2')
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
    mounts[i].decompose(w.position, w.quaternion, w.scale)
    chest.add(w)
    return w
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
  function update(
    dt: number,
    speed: number,
    slot: number,
    pitch: number,
    crouched: boolean,
    ground: boolean,
    snap = false,
  ) {
    if (snap) {
      velocity = speed
      duck = crouched ? 1 : 0
    }
    if (slot !== selected) {
      for (const { joint, q } of arms[slot]) joint.quaternion.copy(q)
      held.forEach((w, i) => (w.visible = i === slot))
      selected = slot
    }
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
    spine.quaternion.setFromAxisAngle(pitchAxis, pitch * 0.63 - duck * 0.09).multiply(rest)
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
  return { root, update, died: 0, life: -1 }
}
