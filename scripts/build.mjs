import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { resolve, delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const win = process.platform === 'win32'
const run = (file, args) => execFileSync(file, args, { stdio: 'inherit' })
const npm = (...args) => (win ? run('cmd.exe', ['/d', '/c', 'npm', ...args]) : run('npm', args))
const localLLVM = process.env.DUST_LLVM_BIN || resolve('.test/llvm-mingw-20261215-ucrt-x86_64/bin')
const cargo = []
if (win && existsSync(resolve(localLLVM, 'dlltool.exe'))) {
  process.env.PATH = localLLVM + delimiter + process.env.PATH
  process.env.RUSTFLAGS = ((process.env.RUSTFLAGS || '') + ' -C link-self-contained=yes').trim()
  cargo.push('+stable-x86_64-pc-windows-gnu')
}
if (process.argv.includes('--test')) {
  run('cargo', [...cargo, 'test', '--release', '--locked', '--manifest-path', 'server/Cargo.toml'])
  npm('test', '--prefix', 'client')
} else {
  if (!existsSync('client/node_modules/.bin/vite') || process.argv.includes('--ci'))
    npm('ci', '--prefix', 'client', '--no-fund', '--no-audit')
  npm('run', 'build', '--prefix', 'client')
  run('cargo', [...cargo, 'build', '--release', '--locked', '--manifest-path', 'server/Cargo.toml'])
  mkdirSync('release', { recursive: true })
  const exe = 'dustline' + (win ? '.exe' : '')
  const from = resolve(process.env.CARGO_TARGET_DIR || 'server/target', 'release', exe)
  copyFileSync(from, 'release/' + exe)
  if (win) copyFileSync('start-server.bat', 'release/start-server.bat')
  copyFileSync('client/src/footsteps-license.txt', 'release/LICENSE-Kenney.txt')
  for (const [name, src] of Object.entries({
    Three: 'three',
    Anton: '@fontsource/anton',
    Barlow: '@fontsource/barlow-condensed',
  })) {
    const dir = resolve('client/node_modules', src)
    const license = readdirSync(dir).find((n) => /^LICENSE(\.\w+)?$/i.test(n))
    copyFileSync(resolve(dir, license), 'release/LICENSE-' + name + '.txt')
  }
  if (existsSync('docs/hosting.md')) copyFileSync('docs/hosting.md', 'release/Hosting.md')
  console.log('Packaged ' + resolve('release', exe))
}
