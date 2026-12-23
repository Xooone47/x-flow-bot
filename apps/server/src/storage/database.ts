import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '../context'
import { configs } from './config'
import { queries } from '../messages/query'
import { ingestion } from '../messages/ingest'

export function openStorage(dir: string, notify: Context['notify'], parseSource: (x: unknown) => unknown) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(dir, 'x-flow.db'))
  db.exec('PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;')
  const version = Number(db.prepare('PRAGMA user_version').get()!.user_version)
  const migrations = ['001-messages.sql', '002-favorites.sql', '003-retention.sql']
  for (let i = version; i < migrations.length; i++) {
    try {
      const sql = readFileSync(new URL(migrations[i], import.meta.url), 'utf8')
      db.exec(`BEGIN IMMEDIATE; ${sql} PRAGMA user_version=${i + 1}; COMMIT;`)
    } catch (e) {
      db.close()
      throw e
    }
  }
  db.exec(`CREATE INDEX IF NOT EXISTS hithink_identity ON messages(identity,seq)
    WHERE json_extract(entry,'$.metadata.provider')='hithink'`)
  const cfg = configs(dir, parseSource)
  return { dir, db, notify, ...cfg, ...queries(db, cfg.config), ...ingestion(db, notify) }
}
