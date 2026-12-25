import * as T from 'three'
import { town } from './town.ts'
import { lights } from './geometry.ts'
import { hands, place, soldier } from './models.ts'
import { Grenades } from './grenades.ts'
import { Piles } from './loot.ts'
import { muzzles, Tracers } from './tracers.ts'
import { cocked, lob, sample, slash, stab, throwing, toss, wind } from './melee.ts'
import { progress, reloads, slideAt } from './reload.ts'
import { R, speed } from './physics.ts'
import { characterOf, characters, seats, sides } from './teams.ts'
import type { Body, Gun, Shot, Snapshot, Vec } from './protocol.ts'

type Soldier = ReturnType<typeof soldier>
/** The elbow of the knife arm below the right edge of the view, and the axis of the forearm mesh. */
const elbow = new T.Vector3(0.3, -0.42, 0.05),
  forearm = new T.Vector3(0, 0, 1)
const shell = new T.SphereGeometry(1, 24, 16)
/** A chevron over teammates. It ignores depth, so it also shows through walls. */
function marker() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const pen = canvas.getContext('2d')!
  pen.beginPath()
  for (const [x, y] of [[8, 14], [32, 34], [56, 14], [56, 30], [32, 52], [8, 30]]) pen.lineTo(x, y)
  pen.closePath()
  pen.lineWidth = 7
  pen.lineJoin = 'round'
  pen.strokeStyle = '#0009'
  pen.stroke()
  pen.fillStyle = 'white'
  pen.fill()
  return new T.SpriteMaterial({
    map: new T.CanvasTexture(canvas),
    sizeAttenuation: false,
    depthTest: false,
    depthWrite: false,
    fog: false,
  })
}

export class View {
  renderer: T.WebGLRenderer
  scene = new T.Scene()
  overlay = new T.Scene()
  cam = new T.PerspectiveCamera(75, 1, 0.04, 200)
  vm = new T.PerspectiveCamera(60, 1, 0.015, 4)
  /** The weapons in the hands of each character, by slot. */
  models = characters.map((_, character) => R.weapons.map((_, slot) => hands(slot, character)))
  /** The character of the local player. */
  figure = 0
  grenades = new Grenades()
  tracers = new Tracers()
  piles = new Piles()
  /** Each seat keeps the models it has shown, built when a player first needs one. */
  people = Array.from({ length: seats }, (): (Soldier | undefined)[] => characters.map(() => undefined))
  badge = marker()
  marks = Array.from({ length: seats }, () => new T.Sprite(this.badge))
  /** A glow around players who cannot be hurt yet. */
  glow = new T.MeshBasicMaterial({ color: 0x7fdcff, transparent: true, depthWrite: false })
  shields = Array.from({ length: seats }, () => new T.Mesh(shell, this.glow))
  frustum = new T.Frustum()
  viewProjection = new T.Matrix4()
  reach = new T.Vector3()
  playerBounds = new T.Sphere(new T.Vector3(), 1.55)
  flash = new T.Mesh(new T.OctahedronGeometry(0.073), new T.MeshBasicMaterial({ color: 0xffdb68 }))
  effects = Array.from({ length: 48 }, () => ({
    mesh: new T.Mesh(new T.IcosahedronGeometry(0.032), new T.MeshBasicMaterial()),
    time: 0,
    /** Milliseconds of remaining life at which the particle has its full size. */
    fade: 75,
    v: new T.Vector3(),
    fall: 0,
  }))
  cursor = 0
  lastFire = -1
  /** The latest knife attack or throw of the local player. */
  strike = { slash: false, time: -1000, slot: 2 }
  /** When the local player last readied a grenade. */
  readied = -1000
  /** When each remote player last began a reload that nothing has cut short. */
  reloading = Array.from({ length: seats }, () => -Infinity)
  /** When a knife last hit the local player, and from which side. */
  jolt = { time: -1000, side: 1 }
  /** The last explosion nearby and how hard it shook the view. */
  shake = { time: -1000, power: 0 }
  /** Eased running speed as a share of the knife's. */
  pace = 0
  swap = -1
  bob = 0
  eye = 0
  stance = 0
  slot = 0
  life = -1
  town: ReturnType<typeof town>
  sun: T.DirectionalLight
  level = -1
  fx = true
  /** Set until the next frame has prepared the shaders of the grenades. */
  cold = true
  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new T.WebGLRenderer({
      canvas,
      powerPreference: 'high-performance',
      antialias: false,
    })
    this.renderer.autoClear = false
    this.town = town(this.scene)
    this.sun = this.town.sun
    this.map(0)
    // Shadows are switched on the sun. Toggling the renderer flag leaves compiled materials stale.
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.autoUpdate = false
    this.renderer.shadowMap.type = T.PCFShadowMap
    lights(this.overlay, 2.5)
    const rim = new T.DirectionalLight(0xc0deff, 1.25)
    rim.position.set(2, 3, -4)
    this.overlay.add(...this.models.flat().map((m) => m.root), this.flash, rim)
    for (const mark of this.marks) {
      mark.scale.setScalar(0.034)
      mark.renderOrder = 10
      mark.visible = false
    }
    for (const shield of this.shields) shield.visible = false
    this.scene.add(...this.effects.map((p) => p.mesh), ...this.marks, ...this.shields, this.grenades.root, this.tracers.root, this.piles.root)
  }
  /** Shows the map a state packet names. The static shadows are drawn again for it. */
  map(index: number) {
    if (this.level === index) return
    this.level = index
    this.prepare(index)
    this.town.show(index)
    this.tracers.clear()
    this.renderer.shadowMap.needsUpdate = true
  }
  /** Builds a map ahead of its first use. */
  prepare(index: number) {
    this.tracers.surfaces(this.town.ready(index))
  }
  resize(fov: number, quality: string, res: number, fx: boolean) {
    this.fx = fx
    // The shadow setting is part of every shader.
    this.cold = true
    const r = this.renderer
    this.sun.castShadow = quality !== 'Off'
    const size = quality === 'High' ? 2048 : 1024
    if (this.sun.shadow.mapSize.x !== size || !this.sun.castShadow) {
      this.sun.shadow.map?.dispose()
      this.sun.shadow.map = null
      this.sun.shadow.mapSize.set(size, size)
    }
    r.shadowMap.needsUpdate = true
    r.setPixelRatio((Math.min(devicePixelRatio, 1.5) * res) / 100)
    r.setSize(innerWidth, innerHeight, false)
    this.cam.fov = fov
    this.cam.aspect = innerWidth / innerHeight
    this.cam.updateProjectionMatrix()
    // Keep the sight and grip in frame on narrow windows without moving the world crosshair.
    this.vm.zoom = Math.min(1, Math.max(0.45, this.cam.aspect / 0.79))
    const margin = 1 - this.vm.zoom
    this.vm.setViewOffset(
      innerWidth,
      innerHeight,
      innerWidth * margin * 0.38,
      -innerHeight * margin * 0.4,
      innerWidth,
      innerHeight,
    )
  }
  /** A burst of droplets or grit that flies off the point a knife touched. */
  burst(e: Shot) {
    const blood = e.victim !== 255
    const away = new T.Vector3().fromArray(e.end).sub(this.reach.fromArray(e.start)).normalize()
    for (let i = 0; i < (blood ? 18 : 10); i++) {
      const f = this.effects[this.cursor++ % this.effects.length]
      f.time = performance.now() + 280 + Math.random() * 220
      f.fade = blood ? 420 : 800
      f.fall = 9
      f.mesh.position.fromArray(e.end)
      f.mesh.material.color.set(blood ? (i % 3 ? 0x8e0d0d : 0xb81a14) : i % 3 ? 0xc9a274 : 0xffe2a0)
      f.v.set(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).multiplyScalar(2.6)
      // Both come back off the surface, or the body and the wall would hide them.
      f.v.addScaledVector(away, blood ? -0.9 : -1.3)
    }
  }
  /** Fire, dust and flying grit where a grenade went off. */
  blast(p: Vec) {
    const now = performance.now()
    this.grenades.blast(p, now, this.fx)
    const power = Math.max(0, 1 - this.cam.position.distanceTo(this.reach.fromArray(p)) / 14)
    if (power > 0) this.shake = { time: now, power }
    if (!this.fx) return
    for (let i = 0; i < 20; i++) {
      const f = this.effects[this.cursor++ % this.effects.length]
      f.time = now + 380 + Math.random() * 420
      f.fade = 620
      f.fall = 11
      f.mesh.position.fromArray(p)
      f.mesh.position.y += 0.1
      f.mesh.material.color.set(i % 3 ? 0x4a4038 : 0xffa63d)
      f.v.set(Math.random() - 0.5, Math.random() * 0.75, Math.random() - 0.5).multiplyScalar(15)
    }
  }
  /** The streak and the bullet hole of a shot. */
  private gunfire(e: Shot, own: boolean) {
    const now = performance.now(),
      eye = new T.Vector3().fromArray(e.start),
      end = new T.Vector3().fromArray(e.end)
    if (this.tracers.due(e.actor, e.weapon, now)) {
      const shown = this.people[e.actor].findIndex((m) => m?.root.parent),
        model = this.people[e.actor][shown]
      const from = muzzles[own ? this.figure : Math.max(0, shown)][e.weapon].clone()
      if (own) {
        // The gun has a camera of its own. Find the point of the world that shows at its muzzle.
        from.applyMatrix4(this.models[this.figure][e.weapon].root.matrix).project(this.vm).unproject(this.cam)
        from.sub(this.cam.position).setLength(0.8).add(this.cam.position)
      } else if (model) model.locate(e.weapon, from)
      else from.copy(eye).setY(eye.y - 0.17)
      this.tracers.shoot(from, end, own)
    }
    if (e.victim === 255) this.tracers.mark(eye, end, this.town.ready(this.level), now)
  }
  effect(e: Shot, own: boolean, hurt: boolean) {
    if (e.kind === 9) {
      if (!hurt) for (const model of this.people[e.victim]) model?.flinch()
      return
    }
    if (e.kind === 7) {
      if (hurt) {
        const side = (e.start[0] - this.cam.position.x) * Math.cos(this.cam.rotation.y) -
          (e.start[2] - this.cam.position.z) * Math.sin(this.cam.rotation.y)
        this.jolt = { time: performance.now(), side: side < 0 ? -1 : 1 }
      } else {
        if (e.victim !== 255) for (const model of this.people[e.victim]) model?.flinch()
        if (this.fx && !(e.info & 16)) this.burst(e)
      }
      return
    }
    if (e.kind === 1 && e.weapon >= 2 && !own)
      for (const model of this.people[e.actor]) model?.strike(!!(e.info & 4))
    if (!this.fx || e.kind !== 1 || e.weapon >= 2) return
    this.gunfire(e, own)
    // Nothing flashes or bursts where the place is only roughly known.
    for (let i = own || e.info & 8 ? 1 : 0; i <= (e.info & 16 ? 0 : 3); i++) {
      const f = this.effects[this.cursor++ % this.effects.length]
      f.time = performance.now() + (i === 0 ? 58 : 190)
      f.fade = 75
      f.fall = 0
      f.v.set(0, 0.42, 0)
      f.mesh.position.fromArray(i === 0 ? e.start : e.end)
      f.mesh.material.color.set(i === 0 ? 0xffc039 : e.victim === 255 ? 0xd2a476 : 0xb52915)
      if (i) {
        f.mesh.position.y += Math.random() * 0.12
        f.mesh.position.x += Math.random() * 0.13 - 0.065
      } else {
        f.mesh.position.y -= 0.17
      }
    }
  }
  remote(history: Snapshot[], at: number, id: number, dt: number, now: number) {
    if (!history.length) return
    this.cam.updateMatrixWorld()
    this.frustum.setFromProjectionMatrix(
      this.viewProjection.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse),
    )
    let a = history[0],
      b = a
    for (const state of history) {
      b = state
      if (state.tick >= at) break
      a = state
    }
    const t = a.tick === b.tick ? 1 : Math.max(0, Math.min(1, (at - a.tick) / (b.tick - a.tick)))
    this.grenades.update(a, b, t, at, this.cam.position, now, dt)
    this.piles.update(b.loot, now)
    const team = b.players[id]?.team || 0
    this.badge.color.set(sides[team].color)
    this.glow.opacity = 0.3 + 0.08 * Math.sin(now * 0.008)
    for (let i = 0; i < seats; i++) {
      const next = b.players[i],
        kind = next?.life && i !== id ? characterOf(next.team, next.figure) : -1
      this.marks[i].visible = this.shields[i].visible = false
      if (next && !next.hp) this.reloading[i] = -Infinity
      // A seat changes character with its team or, in the free-for-all, with a new life.
      this.people[i].forEach((other, k) => {
        if (!other || k === kind) return
        other.root.removeFromParent()
        other.died = 0
      })
      if (!next || kind < 0) continue
      const model = (this.people[i][kind] ??= soldier(kind)),
        root = model.root
      const old = a.players[i]?.life === next.life ? a.players[i]! : next
      const x = old.p[0] + (next.p[0] - old.p[0]) * t,
        y = old.p[1] + (next.p[1] - old.p[1]) * t,
        z = old.p[2] + (next.p[2] - old.p[2]) * t
      if (next.hp) model.died = 0
      else if (!model.died) model.died = now
      this.playerBounds.center.set(x, y + 0.88, z)
      if ((model.died && now - model.died > 450) || !this.frustum.intersectsSphere(this.playerBounds)) {
        root.removeFromParent()
        continue
      }
      if (team && next.team === team && next.hp) {
        this.marks[i].visible = true
        this.marks[i].position.set(x, y + (next.duck ? R.duck : R.height) + 0.3, z)
      }
      if (next.shielded && next.hp) {
        const half = (next.duck ? R.duck : R.height) / 2
        this.shields[i].visible = true
        this.shields[i].position.set(x, y + half, z)
        this.shields[i].scale.set(0.62, half + 0.16, 0.62)
      }
      const dy = next.yaw - old.yaw
      const since = now - this.reloading[i],
        total = (R.weapons[next.slot].reload * 1000) / R.hz
      const dist = Math.hypot(root.position.x - x, root.position.z - z)
      const snap = !root.parent || model.life !== next.life
      const speed = !snap && dt > 0 ? Math.min(dist / dt, 8) : 0
      model.life = next.life
      if (!root.parent) this.scene.add(root)
      root.position.set(x, y, z)
      root.rotation.set(
        model.died ? -(now - model.died) / 300 : 0,
        old.yaw + Math.atan2(Math.sin(dy), Math.cos(dy)) * t,
        0,
        'YXZ',
      )
      model.update(
        dt,
        speed,
        next.slot,
        old.pitch + (next.pitch - old.pitch) * t,
        next.duck,
        next.ground,
        snap,
        since > 0 && since < total ? since / total : 0,
      )
    }
  }
  draw(
    now: number,
    dt: number,
    b: Body,
    gun: Gun,
    yaw: number,
    pitch: number,
    life: number,
    hp: number,
    offset: Vec,
    history: Snapshot[],
    at: number,
    id: number,
    lead: number,
  ) {
    const r = this.renderer,
      cam = this.cam,
      j = gun.slot
    // Life 0 waits for its first round and has no fallen body to look out of.
    const stance = hp || !life ? (b.duck ? R.duck : R.height) - 0.19 : 0.42,
      ease = Math.min(1, dt * (hp ? 26 : 8))
    if (this.life !== life) {
      this.jolt.time = this.shake.time = -1000
      this.stance = stance
      this.eye = stance + b.p[1]
    }
    // Crouching eases in the air too. Only the height of the feet is followed exactly there.
    this.stance += (stance - this.stance) * ease
    if (!b.ground && hp) this.eye = this.stance + b.p[1]
    else this.eye += (stance + b.p[1] - this.eye) * ease
    this.life = life
    cam.position.set(b.p[0] + offset[0], this.eye + offset[1], b.p[2] + offset[2])
    // The sky dome travels with the camera, so no map outgrows it.
    this.town.sky.position.copy(cam.position)
    // Recoil at the pitch limit must not tip the camera over the vertical.
    // A knife wound tips the head aside. It only rolls, so the crosshair stays true.
    const pain = Math.max(0, 1 - (now - this.jolt.time) / 340)
    const jolt = Math.sin(Math.PI * pain ** 2)
    const tremor = Math.max(0, 1 - (now - this.shake.time) / 480) ** 2 * this.shake.power
    const roll = jolt * 0.1 * this.jolt.side + Math.sin(now * 0.055) * tremor * 0.045
    cam.rotation.set(Math.min(pitch + gun.recoil, Math.PI / 2 - 0.01), yaw, roll, 'YXZ')
    this.remote(history, at, id, dt, now)
    for (const f of this.effects) {
      f.mesh.visible = f.time > now
      if (f.mesh.visible) {
        f.mesh.scale.setScalar((f.time - now) / f.fade)
        f.v.y -= f.fall * dt
        f.mesh.position.addScaledVector(f.v, dt)
      }
    }
    this.tracers.update(cam.position, now, this.cold)
    const { samples } = this.grenades
    samples.visible = this.cold
    if (this.cold) samples.position.set(0, 0, -1).applyMatrix4(cam.matrixWorld)
    r.clear()
    r.render(this.scene, cam)
    samples.visible = this.cold = false
    if (!hp) return
    const me = history.at(-1)?.players[id]
    if (me) this.figure = characterOf(me.team, me.figure)
    const { root: g, magazine, slide, arm, hand, hold, shift, load } = this.models[this.figure][j]
    for (const m of this.models.flat()) m.root.visible = m.root === g
    if (this.slot !== j) {
      this.slot = j
      this.swap = now
    }
    const run = b.ground ? speed(b) : 0
    this.bob += dt * run * 2
    this.pace += (run / R.weapons[2].speed - this.pace) * Math.min(1, dt * 10)
    const kick = Math.max(0, 1 - (now - this.lastFire) / 115)
    const reload = progress(gun.reload, R.weapons[j].reload, lead)
    if (slide)
      slide.position.z = Math.max(slideAt(reload, !gun.ammo[j]), 0.045 * Math.sin(Math.PI * kick))
    // After a throw the hand comes back up with the next grenade, if there is one.
    const next = this.strike.time + (R.weapons[j].interval * 1000) / R.hz
    const thrown = !!load && this.strike.slot === j && now < next
    if (load && this.strike.slot === j && !thrown) this.swap = Math.max(this.swap, next)
    const change = Math.max(0, 1 - (now - this.swap) / 255)
    const swayX = Math.sin(this.bob) * run * 0.0013,
      swayY = Math.cos(this.bob * 2) * run * 0.0008
    if (arm) {
      const since = now - this.strike.time
      const [far, near] = load ? [toss, lob] : [stab, slash]
      // A grenade rests in the hand, is drawn back while the button is held and then thrown.
      const full = load && gun.ammo[j] > 0 && !thrown,
        second = full ? gun.prime === 2 : this.strike.slash
      const time = !load
        ? since
        : !full
          ? throwing(since, Math.min(cocked, this.strike.time - this.readied))
          : gun.prime
            ? Math.min(cocked, now - this.readied)
            : 0
      const [x, y, z, pitch, yaw, roll] = sample(second ? near : far, time)
      if (load) load.visible = full || since < wind
      const breath = Math.sin(now * 0.0016)
      // The knife is drawn from below, the point rising last.
      const draw = change * change
      // The arm pumps while running and settles for an attack.
      const pump = this.pace * T.MathUtils.smoothstep(now - this.strike.time, 260, 520)
      const swing = Math.sin(this.bob) * pump,
        bounce = Math.cos(this.bob * 2) * pump
      g.position.set(
        x + swayX + swing * 0.02,
        y + swayY + breath * 0.0012 - draw * 0.24 + bounce * 0.012 - pump * 0.012,
        z + draw * 0.06 - swing * 0.028,
      )
      g.rotation.set(
        pitch + breath * 0.006 - draw * 0.9 + bounce * 0.05 - pump * 0.08,
        yaw + draw * 0.5 + swing * 0.09,
        roll - draw * 0.5 + swing * 0.12,
      )
      // The forearm keeps pointing at the elbow, so the wrist does the turning.
      g.updateMatrix()
      const aim = g.worldToLocal(this.reach.copy(elbow)).sub(arm.position).normalize()
      arm.quaternion.setFromUnitVectors(forearm, aim)
    } else {
      const plan = reloads[j]
      const [x, y, z, pitch, yaw, roll] = sample(plan.gun, reload)
      g.position.set(
        (j === 0 ? 0.212 : 0.181) + swayX + x,
        (j === 0 ? -0.17 : -0.127) + swayY + y - change * 0.26,
        (j === 0 ? -0.428 : -0.401) + kick * 0.045 + z,
      )
      g.rotation.set(0.028 + kick * 0.086 + pitch, 0.149 + yaw, roll - 0.048)
      // The left hand lives on the rifle and only visits the pistol.
      hand!.visible = j === 0 || reload > 0
      place(hand!, sample(plan.hand, reload), shift)
      magazine!.matrix.identity()
      if (reload > plan.take && reload < plan.seat) magazine!.matrix.multiplyMatrices(hand!.matrix, hold)
      magazine!.matrix.decompose(magazine!.position, magazine!.quaternion, magazine!.scale)
    }
    g.position.y -= jolt * 0.035
    this.flash.visible = this.fx && j < 2 && now - this.lastFire < 51
    if (this.flash.visible) {
      g.updateMatrix()
      this.flash.position.copy(muzzles[this.figure][j]).applyMatrix4(g.matrix)
      this.flash.scale.set(0.72, 0.81, 1.52)
      this.flash.rotation.z = now * 0.02
    }
    r.clearDepth()
    r.render(this.overlay, this.vm)
  }
}
