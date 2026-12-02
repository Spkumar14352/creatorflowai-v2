/* global process, console */
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'

const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
const build = readdirSync('dist', { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => entry.parentPath + '/' + entry.name)
const credential = /(?:-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|\bsb_secret_[\w-]{24,}|\brzp_live_[A-Za-z0-9]{14,}|\bsk-(?:proj-)?[\w-]{35,})/
const forbidden = tracked.filter((path) => /(?:^|\/)\.env(?:\.|$)/.test(path) && !path.endsWith('/.env.example') && path !== '.env.example'
  || /\.(?:pem|key|p12|pfx)$/i.test(path))
const leaked = [...tracked, ...build].filter((path) => credential.test(readFileSync(path, 'utf8')))
const sourceMaps = build.filter((path) => path.endsWith('.map'))
const findings = [...new Set([...forbidden, ...leaked, ...sourceMaps])]
if (findings.length) {
  console.error('Review credentials or build artifacts in these paths:\n' + findings.join('\n'))
  process.exitCode = 1
} else {
  console.log('Credential pattern scan passed for tracked and built files. No published source maps.')
}
