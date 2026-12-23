import WebSocket from 'ws'
import { Decoder, input, join } from '../src/protocol.ts'
import { sleep, url, run } from './harness.mjs'
import assert from 'node:assert/strict'
const now = () => performance.now()
const seconds = +(process.env.SECONDS_TO_RUN || 15),
  impaired = process.argv.includes('--impaired'),
  both = process.argv.includes('--both')
const count = Number(process.env.CLIENTS || 16)
assert(count > 0 && count <= 16)
const percentile = (a, p) => a.sort((x, y) => x - y)[Math.floor(a.length * p)]
// Ordered bandwidth and delay shaper. All sizes here are WebSocket payloads.
function pipe(bytesPerSec) {
  let tail = 0
  const queue = []
  function flush() {
    const t = now()
    while (queue.length && queue[0].due <= t) {
      const { fn, b } = queue.shift()
      fn(b)
    }
    if (queue.length) setTimeout(flush, Math.max(1, queue[0].due - now()))
  }
  return (b, fn) => {
    if (!impaired) return fn(b)
    const t = now()
    tail = Math.max(t + 30 + Math.random() * 20, tail + (1000 * b.byteLength) / bytesPerSec)
    queue.push({ b, fn, due: tail })
    if (queue.length === 1) setTimeout(flush, tail - t)
  }
}
/** Seats clients in the free-for-all, or alternately in both teams. */
export async function traffic(n = count, teams = false) {
  return Promise.all(
    Array.from(
      { length: n },
      (_, i) =>
        new Promise((ready, reject) => {
          const ws = new WebSocket(url),
            dec = new Decoder(),
            send = pipe(1800),
            receive = pipe(16000)
          const c = {
            ws,
            pipe: send,
            seq: 0,
            acks: 0,
            shots: 0,
            kills: 0,
            in: 0,
            out: 0,
            snaps: 0,
            full: 0,
            latency: [],
            pings: [],
            times: new Map(),
            restart: false,
            results: false,
          }
          ws.binaryType = 'arraybuffer'
          ws.on('open', () => ws.send(join('Load' + i, teams ? 1 + (i % 2) : 0)))
          ws.on('error', reject)
          ws.on('message', (b) =>
            receive(b, (b) => {
              if (ws.readyState !== 1) return
              c.in += b.byteLength
              const m = dec.read(b)
              if (m.type === 255) reject(Error('join rejected ' + m.reason))
              if (m.type === 129) {
                c.id = m.id
                ready(c)
              }
              if (m.type === 130) {
                new Uint8Array(b)[0] = 3
                send(b, (b) => {
                  if (ws.readyState === 1) ws.send(b)
                })
              }
              if (m.type === 132 && m.kind === 1) {
                c.shots++
                if (m.info & 2) c.kills++
              }
              if (m.type !== 131) return
              if (!c.first) {
                c.first = m.tick
                c.start = now()
              }
              c.last = m.tick
              c.end = now()
              c.snaps++
              if (m.full) c.full++
              if (m.results) {
                c.results = true
                c.final ??= m.scores
              }
              if (!m.results && c.results && !c.restart) {
                c.resetScores = m.scores
                c.restart = true
              }
              const t = c.times.get(m.ack)
              if (t) {
                c.latency.push(now() - t)
                c.acks++
              }
              for (const k of c.times.keys()) {
                if (k > m.ack) break
                c.times.delete(k)
              }
              if (m.ack > 80) c.pings.push(m.scores.find((p) => p.id === c.id)?.ping ?? 0)
              c.state = m
            }),
          )
        }),
    ),
  )
}
export function drive(clients) {
  const start = now()
  let tick = 0,
    paused = false
  return setInterval(() => {
    const ms = now() - start
    if (impaired && !paused && ms > 3000) {
      paused = true
      clients.at(-1).ws.pause()
      setTimeout(() => clients.at(-1).ws.resume(), 2200)
    }
    const target = Math.floor(ms * 0.064)
    tick = Math.max(tick, target - 4)
    while (tick < target) {
      tick++
      clients.forEach((c, i) => {
        if (c.ws.readyState !== 1 || c.ws.bufferedAmount > 1024 || c.state?.results) return
        if (impaired && i === 0 && ms > 6000 && ms < 7350) return
        const yaw = ((tick * 0.012 + i) % 6.28) - 3.14
        const b = input({
          seq: ++c.seq,
          flags: 1 | (tick % 53 < 20 ? 8 : 0) | (tick % 107 < 4 ? 16 : 0) | (tick % 400 < 202 ? 128 : 0),
          weapon: 0,
          yaw,
          pitch: 0,
        })
        c.times.set(c.seq, now())
        c.out += b.byteLength
        if (!impaired) c.ws.send(b)
        else {
          c.pipe ??= pipe(1800)
          c.pipe(b, (b) => {
            if (c.ws.readyState === 1) c.ws.send(b)
          })
        }
      })
    }
  }, 4)
}
if (import.meta.main)
  await run(async () => {
    // With both rooms full, each client still only sees its own room.
    const clients = await traffic()
    if (both) clients.push(...(await traffic(count, true)))
    const timer = drive(clients)
    try {
      await sleep(seconds * 1000)
      clearInterval(timer)
      await sleep(impaired ? 400 : 140)
      const c = clients[0],
        rates = clients.map((c) => ((c.last - c.first) * 1000) / (c.end - c.start))
      const lat = clients.flatMap((c) => c.latency),
        pings = clients.flatMap((c) => c.pings)
      const avg = (f) => clients.reduce((sum, x) => sum + f(x), 0) / clients.length
      console.log({
        seconds,
        impaired,
        count: clients.length,
        shots: c.shots,
        kills: c.kills,
        simHz: avg((c) => ((c.last - c.first) * 1000) / (c.end - c.start)),
        minHz: Math.min(...rates),
        snapshots: avg((c) => ((c.snaps - 1) * 1000) / (c.end - c.start)),
        rxBps: avg((c) => c.in / seconds),
        txBps: avg((c) => c.out / seconds),
        ack50: percentile(lat, 0.5),
        ack95: percentile(lat, 0.95),
        ping50: percentile(pings, 0.5),
        ping95: percentile(pings, 0.95),
        results: c.results,
        restarted: c.restart,
      })
      for (const c of clients) {
        assert.equal(c.ws.readyState, 1)
        assert.equal(c.state.scores.length, count)
        assert(c.full >= Math.floor(seconds * 0.8) && c.acks > seconds * 12)
        assert(c.state.ack >= c.seq - 8)
        assert(c.shots > 0)
        if (seconds >= 310) {
          assert(c.restart && c.final.length === count)
          assert(c.resetScores.every((p) => !p.kills && !p.deaths))
          assert.equal(
            c.final.reduce((s, p) => s + p.kills - p.deaths, 0),
            0,
          )
        }
      }
      assert(Math.min(...rates) > 62)
    } finally {
      clearInterval(timer)
      for (const c of clients) c.ws.close()
    }
  })
