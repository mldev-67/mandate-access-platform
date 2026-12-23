import {randomBytes} from 'node:crypto'
import {appendFileSync, readFileSync} from 'node:fs'

// Upgrade existing installations without rotating login, VPN or database secrets.
const path = '.local/env'
const env = readFileSync(path, 'utf8')
const missing = ['AUDIT_READER_PASS', 'AUDIT_WRITER_PASS', 'ARCHIVE_ROOT_PASS', 'BACKUP_READER_PASS', 'GRAFANA_PASS', 'RUNTIME_PASS']
  .filter(key => !new RegExp('^' + key + '=', 'm').test(env))
if (missing.length) {
  const values = missing.map(key => key + '=' + randomBytes(32).toString('hex'))
  appendFileSync(path, (env.endsWith('\n') ? '' : '\n') + values.join('\n') + '\n')
}
