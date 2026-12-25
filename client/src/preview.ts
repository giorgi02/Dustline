import * as T from 'three'
import { soldier } from './models.ts'
import { $, text } from './ui.ts'
import { characters } from './teams.ts'

// Render the actual remote player, using its gameplay poses and shared textures.
export function setupPreview() {
  const open = $('open-operator') as HTMLButtonElement,
    dialog = $('operator') as HTMLDialogElement
  const canvas = $('turntable') as HTMLCanvasElement
  let renderer: T.WebGLRenderer, players: ReturnType<typeof soldier>[]
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(28, 1, 0.05, 10)
  const key = new T.DirectionalLight(0xfff2dc, 2.9),
    rim = new T.DirectionalLight(0xc0d9ff, 3.6)
  key.position.set(2, 3, 4)
  rim.position.set(-2, 2, -3)
  scene.add(key, rim, new T.HemisphereLight(0xeaf4ff, 0xe9d5c0, 1.8))
  let who = 0,
    weapon = 0,
    mode = 0,
    yaw = Math.PI + 0.68,
    last = 0,
    frame = 0
  function choices(cls: string, change: (i: number) => void) {
    const nodes = dialog.querySelectorAll<HTMLButtonElement>(cls + ' button')
    nodes.forEach((button, i) => {
      button.setAttribute('aria-pressed', String(i === 0))
      button.onclick = () => {
        nodes.forEach((el) => el.setAttribute('aria-pressed', String(el === button)))
        change(i)
      }
    })
  }
  function choose(i: number) {
    who = i
    text('operator-code', characters[i].code)
    text('operator-name', characters[i].name)
    dialog.querySelectorAll('.kit button').forEach((b, k) => (b.textContent = characters[i].weapons[k]))
    players?.forEach((p, k) => (p.root.visible = k === i))
  }
  choices('.who', choose)
  choices('.kit', (i) => (weapon = i))
  choices('.motion', (i) => (mode = i))
  canvas.onpointerdown = (e) => canvas.setPointerCapture(e.pointerId)
  canvas.onpointermove = (e) => {
    if (canvas.hasPointerCapture(e.pointerId)) yaw += e.movementX * 0.013
  }
  function draw(now: number) {
    if (!dialog.open) return
    const dt = Math.min(0.08, (now - last) / 1000)
    last = now
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (w && h) {
      if (
        canvas.width !== Math.floor(w * renderer.getPixelRatio()) ||
        canvas.height !== Math.floor(h * renderer.getPixelRatio())
      ) {
        renderer.setSize(w, h, false)
        cam.aspect = w / h
        cam.updateProjectionMatrix()
      }
      // Allow the muzzle to rotate past the silhouette, even on narrow screens.
      const reach = weapon === 0 ? 1.01 : 0.82
      const width = Math.max(0.7, reach * Math.abs(Math.sin(yaw)) + 0.2)
      cam.position.set(0, 1.16, Math.max(4.24, (width * 3.85) / cam.aspect))
      cam.lookAt(0, 0.93, 0)
      players[who].root.rotation.y = yaw
      players[who].update(dt, [0, 1.55, 5.15, 0][mode], weapon, -0.18, mode === 3, true)
      renderer.render(scene, cam)
    }
    frame = requestAnimationFrame(draw)
  }
  dialog.onclose = () => cancelAnimationFrame(frame)
  open.disabled = false
  open.onclick = () => {
    if (!renderer) {
      renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true })
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
      players = characters.map((_, i) => soldier(i))
      scene.add(...players.map((p) => p.root))
      choose(who)
    }
    dialog.showModal()
    last = performance.now()
    draw(last)
  }
}
