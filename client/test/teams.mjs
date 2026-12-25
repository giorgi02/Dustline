// Plays the team room in two browsers. The screenshots go to .test.
import { chromium } from 'playwright-core'
import { run, base, root, sleep } from './harness.mjs'
import { traffic, drive } from './load.mjs'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
const out = root + '.test/'
await mkdir(out, { recursive: true })
await run(async () => {
  const browser = await chromium.launch({
    channel: process.env.BROWSER || 'chrome',
    headless: true,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  })
  const failures = []
  let clients = [],
    timer
  try {
    async function open(viewport) {
      const page = await browser.newPage({ viewport })
      page.on('pageerror', (e) => failures.push(e.message))
      await page.goto(base, { waitUntil: 'networkidle' })
      await page.waitForSelector('#play:enabled')
      return page
    }
    async function join(page, name, side) {
      await page.fill('#nick', name)
      await page.click('[data-team="' + side + '"]')
      assert.equal(await page.getAttribute('[data-team="' + side + '"]', 'aria-pressed'), 'true')
      await page.click('#play')
      await page.waitForSelector('#hud', { timeout: 8000 })
      await sleep(900)
      if (await page.isVisible('#pause')) await page.click('#resume')
    }
    const a = await open({ width: 1366, height: 768 }),
      b = await open({ width: 340, height: 769 })
    // Inspect the second fighter with every weapon and movement.
    await a.click('#open-operator')
    const preview = a.locator('#operator')
    await preview.getByRole('button', { name: 'Nomad', exact: true }).click()
    assert.match(await a.innerText('#operator-title'), /C4 Nomad/i)
    for (const kit of ['AR-30', 'K-12', 'Talon']) {
      await preview.getByRole('button', { name: kit, exact: true }).click()
      for (const motion of ['Stand', 'Walk', 'Run', 'Crouch']) {
        await preview.getByRole('button', { name: motion, exact: true }).click()
        await sleep(420)
        await a.locator('#turntable').screenshot({ path: out + 'nomad-' + kit + '-' + motion + '.png' })
      }
    }
    await a.keyboard.press('Escape')
    // The team is the player's own choice, so none is preselected.
    assert(!(await a.isVisible('#teams')))
    for (const page of [a, b]) await page.click('[data-mode="1"]')
    assert.equal(await a.locator('#teams [aria-pressed="true"]').count(), 0)
    await a.fill('#nick', 'Rook')
    await a.click('#play')
    assert.equal(await a.innerText('#error'), 'Choose a team')
    assert(!(await a.isVisible('#hud')))
    clients = await traffic(12, true)
    await sleep(3700)
    assert.match(await a.innerText('#side-1'), /6 \/ 8/)
    await a.screenshot({ path: out + 'team-menu.png' })
    await b.screenshot({ path: out + 'team-menu-narrow.png' })
    await a.setViewportSize({ width: 1100, height: 600 })
    await a.screenshot({ path: out + 'team-menu-short.png' })
    await a.setViewportSize({ width: 1366, height: 768 })
    await join(a, 'Rook', 1)
    await join(b, 'Kite', 2)
    await a.bringToFront()
    assert.match(await a.innerText('#stats'), /Breachers/i)
    assert.match(await b.innerText('#stats'), /Nomads/i)
    timer = drive(clients)
    for (let i = 0; i < 6; i++) {
      await sleep(1500)
      await a.screenshot({ path: out + 'team-game-' + i + '.png' })
    }
    // Each side carries its own weapons.
    assert.match(await a.textContent('#ammo'), /^M4/)
    assert.match(await b.textContent('#ammo'), /^AR-30/)
    await b.screenshot({ path: out + 'team-game-narrow.png' })
    await a.keyboard.down('Tab')
    await sleep(300)
    await a.screenshot({ path: out + 'team-board.png' })
    assert.equal(await a.locator('#board tr.side').count(), 2)
    assert.equal(await a.locator('#board tbody tr:not(.side)').count(), 14)
    await a.keyboard.up('Tab')
    // Leaving returns to the lobby, where the other team can be chosen.
    await a.evaluate(() => document.exitPointerLock())
    await a.waitForSelector('#pause', { state: 'visible' })
    await a.click('#leave')
    await a.waitForSelector('#lobby', { state: 'visible' })
    await join(a, 'Rook', 2)
    assert.match(await a.innerText('#stats'), /Nomads/i)
    if (process.argv.includes('--round')) {
      await a.locator('#next').filter({ hasText: /Next match/ }).waitFor({ timeout: 310000 })
      const result = await a.innerText('#round')
      const points = [1, 2].map(async (n) => Number(await a.innerText('#score-' + n)))
      const [one, two] = await Promise.all(points)
      console.log(result, one, two)
      const text = one === two ? 'Draw' : (one > two ? 'Breachers' : 'Nomads') + ' win'
      assert.equal(result.toLowerCase(), (text + ' · ' + Math.max(one, two) + '–' + Math.min(one, two)).toLowerCase())
      await a.screenshot({ path: out + 'team-results.png' })
      await a.waitForSelector('#board', { state: 'hidden', timeout: 12000 })
      await sleep(500)
      for (const n of [1, 2]) assert.equal(await a.innerText('#score-' + n), '0')
      await a.screenshot({ path: out + 'team-next.png' })
    }
    assert.deepEqual(failures, [])
    console.log('Verified team choice, scoreboard and switching sides')
  } finally {
    clearInterval(timer)
    for (const c of clients) c.ws.close()
    await browser.close()
  }
})
