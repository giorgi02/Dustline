import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
export { sleep }
export const root = fileURLToPath(new URL('../../', import.meta.url))
export const base =
  process.env.DUST_TEST_URL ||
  'http://' + (process.env.DUST_TEST_HOST || '127.0.0.1') + ':' + (process.env.DUST_TEST_PORT || 18361)
export const url = base.replace(/^http/, 'ws') + '/ws'
export async function run(fn) {
  if (process.env.DUST_TEST_URL) return fn()
  const bin =
    process.env.DUST_BIN ||
    resolve(root, 'server/target/release/dustline' + (process.platform === 'win32' ? '.exe' : ''))
  const server = spawn(bin, [], {
    env: {
      ...process.env,
      DUST_BIND: process.env.DUST_TEST_HOST ? '0.0.0.0:' + new URL(base).port : new URL(base).host,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  server.stdout.on('data', (b) => process.stdout.write(b))
  try {
    for (let j = 0; j < 100; j++) {
      if (server.exitCode != null) throw Error('server exit ' + server.exitCode)
      if (await fetch(base + '/ws/status', { signal: AbortSignal.timeout(500) }).catch(() => false))
        return await fn()
      await sleep(50)
    }
    throw Error('server did not listen')
  } finally {
    if (server.exitCode === null) {
      server.kill()
      await once(server, 'exit')
    }
  }
}
