import { chromium } from 'playwright-core'
import { run, base, root, sleep } from './harness.mjs'
import { Decoder } from '../src/protocol.ts'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { traffic, drive } from './load.mjs'
const out = root + '.test/'
await mkdir(out, { recursive: true })
await run(async () => {
  const browser = await chromium.launch({
    channel: process.env.BROWSER || 'chrome',
    headless: true,
    args: [
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  })
  const failures = []
  let clients = [],
    timer
  try {
    async function player(name, first = false) {
      const narrow = !first && process.argv.includes('--narrow')
      const page = await browser.newPage({
        viewport: narrow ? { width: 319, height: 769 } : { width: 1366, height: 768 },
      })
      if (narrow) {
        await page.addInitScript(() => {
          HTMLCanvasElement.prototype.requestPointerLock = () => Promise.reject(new Error('Unavailable'))
        })
      }
      const log = {
        page,
        shots: 0,
        slashes: 0,
        slots: new Set(),
        jump: false,
        crouch: false,
        moved: false,
        reload: false,
      }
      page.on('pageerror', (e) => {
        console.error(e)
        failures.push(e.message)
      })
      page.on('console', (m) => {
        if (m.type() === 'error' || m.type() === 'warning') console.log(m.text().slice(0, 240))
      })
      const dec = new Decoder()
      page.on('websocket', (socket) =>
        socket.on('framereceived', ({ payload }) => {
          const s = dec.read(Uint8Array.from(payload).buffer)
          if (s.type === 129) log.id = s.id
          if (s.type === 131) {
            const me = s.players[log.id]
            if (!me) return
            log.state = s
            log.slots.add(me.slot)
            log.jump ||= !me.ground
            log.crouch ||= me.duck
            log.moved ||= Math.hypot(...s.v) > 1
            log.reload ||= !!s.reload
          }
          if (s.type === 132 && s.kind === 1 && s.actor === log.id) {
            log.shots++
            if (s.info & 4) log.slashes++
          }
        }),
      )
      await page.goto(base, { waitUntil: 'networkidle' })
      if (narrow) await page.screenshot({ path: out + 'narrow-menu.png' })
      if (first) {
        await page.screenshot({ path: out + 'menu.png' })
        await page.click('#open-operator', { timeout: 8000 })
        const preview = page.locator('#operator')
        await preview.screenshot({ path: out + 'breacher.png' })
        for (const choice of ['Walk', 'Run', 'Crouch', 'Stand', 'K-12', 'Talon', 'AR-30']) {
          const button = preview.getByRole('button', { name: choice, exact: true })
          await button.click()
          assert.equal(await button.getAttribute('aria-pressed'), 'true')
          await sleep(180)
        }
        await page.keyboard.press('Escape')
        assert(!(await preview.isVisible()))
        await page.click('[data-open="settings"]')
        await page.getByLabel('Network statistics').check()
        await page.screenshot({ path: out + 'settings.png' })
        await page.click('#settings .primary')
      }
      await page.fill('#nick', name)
      await page.click('#play')
      await page.waitForSelector('#hud', { timeout: 8000 })
      await sleep(950)
      if (await page.isVisible('#pause')) await page.click('#resume')
      console.log(
        name,
        await page.evaluate(() => [
          document.pointerLockElement?.id,
          document.querySelector('#debug').innerText,
        ]),
      )
      return log
    }
    const a = await player('Rook', true),
      p = a.page
    await p.screenshot({ path: out + 'game.png' })
    // Read a fresh server snapshot after each change, including overlapping bindings.
    async function checkCrouch(player, expected) {
      const tick = player.state.tick
      for (let i = 0; i < 80 && player.state.tick < tick + 10; i++) await sleep(25)
      assert(player.state.tick >= tick + 10, 'No fresh snapshots')
      assert.equal(player.state.players[player.id].duck, expected)
    }
    for (const key of ['ControlLeft', 'ControlRight', 'c']) {
      await p.keyboard.down(key)
      await checkCrouch(a, true)
      await p.keyboard.up(key)
      await checkCrouch(a, false)
    }
    await p.keyboard.down('c')
    await p.keyboard.down('ControlLeft')
    await p.keyboard.up('c')
    await checkCrouch(a, true)
    await p.keyboard.up('ControlLeft')
    await checkCrouch(a, false)
    await p.keyboard.down('w')
    await sleep(360)
    await p.keyboard.press('Space')
    await sleep(760)
    await p.keyboard.up('w')
    await p.mouse.down()
    await sleep(420)
    await p.mouse.up()
    await p.keyboard.press('r')
    await sleep(380)
    await p.keyboard.press('2')
    await sleep(490)
    await p.mouse.down()
    await p.mouse.up()
    await sleep(350)
    await p.screenshot({ path: out + 'pistol.png' })
    await p.keyboard.press('3')
    await sleep(480)
    await p.mouse.down()
    await p.mouse.up()
    await sleep(350)
    await p.screenshot({ path: out + 'knife.png' })
    await p.mouse.down({ button: 'right' })
    await sleep(110)
    await p.screenshot({ path: out + 'slash.png' })
    await p.mouse.up({ button: 'right' })
    await sleep(500)
    assert.equal(a.slashes > 0, await p.evaluate(() => !!document.pointerLockElement))
    await p.keyboard.press('1')
    await sleep(440)
    // With Shift held the browser reports a horizontal wheel. Both directions must still differ.
    for (const [delta, slot] of [[100, 1], [-100, 0], [-100, 4], [100, 0]]) {
      await p.mouse.wheel(delta, 0)
      await sleep(480)
      assert.equal(a.state.players[a.id].slot, slot)
    }
    // Q returns to the weapon held before, here the smoke, and back again. Holding it switches once.
    async function quick(player, keys, slot) {
      for (const key of keys) await player.page.keyboard.down(key)
      for (const key of new Set(keys)) await player.page.keyboard.up(key)
      await sleep(900)
      assert.equal(player.state.players[player.id].slot, slot, 'after ' + keys)
    }
    await quick(a, ['q'], 4)
    await quick(a, ['q', 'q', 'q'], 0)
    await quick(a, ['2'], 1)
    await quick(a, ['q'], 0)
    await quick(a, ['q'], 1)
    // The classic quick switch, faster than the draw: knife and straight back.
    await quick(a, ['3', 'q'], 1)
    await quick(a, ['1'], 0)
    // A thrown grenade is gone for this life. The rifle comes back up, and the wheel passes the empty slot.
    await quick(a, ['4'], 3)
    await p.mouse.down()
    await p.mouse.up()
    await sleep(1300)
    const thrown = a.state.players[a.id]
    assert.deepEqual([thrown.slot, a.state.ammo[3], a.state.ammo[4]], [0, 0, 1])
    await quick(a, ['4'], 0)
    await quick(a, ['3'], 2)
    await p.mouse.wheel(100, 0)
    await sleep(480)
    assert.equal(a.state.players[a.id].slot, 4)
    await quick(a, ['1'], 0)
    console.log('input', a.shots, [...a.slots], a.jump, a.crouch, a.moved, a.reload)
    const b = await player('Kite')
    // A new life has held nothing else yet, so Q draws the pistol.
    await quick(b, ['q'], 1)
    await quick(b, ['q'], 0)
    if (process.argv.includes('--narrow')) {
      assert(await b.page.isVisible('#drag-look'))
      for (const slot of [4, 5, 1, 2, 3]) {
        await b.page.keyboard.press(String(slot))
        await sleep(440)
        assert.equal(b.state.players[b.id].slot, slot - 1)
        await b.page.screenshot({ path: out + 'narrow-' + slot + '.png' })
      }
      await b.page.keyboard.down('ControlRight')
      await checkCrouch(b, true)
      await b.page.keyboard.press('Escape')
      await checkCrouch(b, false)
      await b.page.keyboard.up('ControlRight')
      await b.page.click('#resume')
      await b.page.waitForSelector('#pause', { state: 'hidden', timeout: 2500 })
      await b.page.mouse.down({ button: 'right' })
      await b.page.mouse.move(140, 270)
      await b.page.mouse.up({ button: 'right' })
      // Retry pointer lock while crouching and firing after a temporary refusal.
      await b.page.evaluate(() => delete HTMLCanvasElement.prototype.requestPointerLock)
      await b.page.keyboard.down('c')
      await checkCrouch(b, true)
      await b.page.mouse.down()
      await b.page.waitForFunction(() => document.pointerLockElement?.id === 'arena', null, {
        timeout: 2500,
      })
      await checkCrouch(b, true)
      await b.page.mouse.up()
      await b.page.keyboard.up('c')
      await checkCrouch(b, false)
    }
    await b.page.keyboard.down('Tab')
    await sleep(300)
    await b.page.screenshot({ path: out + 'board.png' })
    await b.page.keyboard.up('Tab')
    assert.equal(b.state.scores.length, 2)
    await p.bringToFront()
    if (await p.isVisible('#pause')) await p.click('#resume')
    if (process.argv.includes('--full')) {
      clients = await traffic(14)
      timer = drive(clients)
    }
    await p.keyboard.down('s')
    await sleep(840)
    await p.keyboard.up('s')
    await sleep(360)
    await p.screenshot({ path: out + 'profile.png' })
    console.log(
      'GPU',
      await p.evaluate(() => {
        const gl = document.querySelector('canvas').getContext('webgl2')
        return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
      }),
    )
    const times = await p.evaluate(async () => {
      const d = []
      let last = performance.now(),
        start = last
      while (last - start < 4000) {
        const t = await new Promise(requestAnimationFrame)
        d.push(t - last)
        last = t
      }
      return d
    })
    times.sort((x, y) => x - y)
    console.log(2 + clients.length, 'clients', await p.innerText('#debug'), {
      fps: (1000 * times.length) / times.reduce((x, y) => x + y, 0),
      median: times[Math.floor(times.length * 0.5)],
      p95: times[Math.floor(times.length * 0.95)],
    })
    if (process.argv.includes('--round')) {
      const map = a.state.map,
        names = ['Sirocco', 'Khamsin']
      await p
        .locator('#next')
        .filter({ hasText: /Next match/ })
        .waitFor({ timeout: 310000 })
      // The first vote would keep the map, the second one changes it.
      const next = p.locator('#next')
      if (await p.isVisible('#pause')) await p.click('#resume')
      for (const pick of [map, 1 - map]) {
        await p.keyboard.press(String(pick + 1))
        await p.locator('#vote .own').filter({ hasText: names[pick] }).waitFor({ timeout: 1500 })
        assert.match(await next.innerText(), new RegExp(names[pick], 'i'))
      }
      await p.screenshot({ path: out + 'results.png' })
      assert.equal(await p.locator('#board tbody tr').count(), 2 + clients.length)
      await p.waitForSelector('#board', { state: 'hidden', timeout: 12000 })
      assert(a.state.remaining > 19000)
      assert(a.state.scores.every((row) => !row.kills && !row.deaths))
      // The new round plays on the other map and the browser has loaded it.
      assert.equal(a.state.map, 1 - map)
      await sleep(600)
      await p.screenshot({ path: out + 'next.png' })
      console.log('Verified final standings and restart')
    }
    await b.page.close()
    for (let i = 0; i < 100 && a.state.scores.length > 1 + clients.length; i++) await sleep(50)
    assert.equal(a.state.scores.length, 1 + clients.length)
    // A server that accepts the connection but never answers returns the player to the menu.
    const silent = await browser.newPage()
    await silent.routeWebSocket(/\/ws$/, () => {})
    await silent.goto(base)
    await silent.waitForSelector('#play:enabled')
    await silent.fill('#nick', 'Echo')
    await silent.click('#play')
    await silent.locator('#error').filter({ hasText: /not responding/ }).waitFor({ timeout: 9000 })
    assert(await silent.isEnabled('#play'))
    await silent.waitForFunction(() => !document.pointerLockElement, null, { timeout: 2500 })
    assert.deepEqual(failures, [])
    assert(a.shots >= 4 && a.jump && a.crouch && a.moved && a.reload && a.slots.size === 5)
  } finally {
    clearInterval(timer)
    for (const c of clients) c.ws.close()
    await browser.close()
  }
})
