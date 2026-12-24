// The typed lint: oxlint with the type-aware rules run by tsrs-lint (oxlint's typed backend). `npx oxlint` alone skips
// the typed rules; this is the full run and the one that must be clean (no warning baseline: a rule is an error or off).
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const exe = process.platform === 'win32' ? '.cmd' : ''
// Through a shell on Windows (a .cmd shim), where node passes the command line as it is: quoted for a path with spaces.
const bin = join(root, 'node_modules', '.bin', `oxlint${exe}`)
const r = spawnSync(process.platform === 'win32' ? `"${bin}"` : bin, ['-c', '.oxlintrc.json', '--type-aware', '--deny-warnings', 'hooks', 'scripts', 'tests'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, OXLINT_TSGOLINT_PATH: join(root, 'node_modules', '.bin', `tsrs-lint${exe}`) },
})
process.exit(r.status ?? 1)
