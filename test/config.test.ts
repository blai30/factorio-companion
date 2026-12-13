import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'

import { loadEnvFile } from '../src/config.ts'

const NAMES = ['COMPANION_TEST_SET', 'COMPANION_TEST_EMPTY', 'COMPANION_TEST_EXISTING']

function envFile(content: string) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'companion-env-')), '.env')
  fs.writeFileSync(file, content)
  return file
}

describe('loadEnvFile', () => {
  afterEach(() => {
    for (const name of NAMES) delete process.env[name]
  })

  it('sets variables, skips empty ones, and keeps what the environment already has', () => {
    process.env.COMPANION_TEST_EXISTING = 'from environment'
    loadEnvFile(
      envFile(
        '# comment\nCOMPANION_TEST_SET=.dev/factorio\nCOMPANION_TEST_EMPTY=\nCOMPANION_TEST_EXISTING=from file\n'
      )
    )
    assert.equal(process.env.COMPANION_TEST_SET, '.dev/factorio')
    assert.equal(process.env.COMPANION_TEST_EMPTY, undefined)
    assert.equal(process.env.COMPANION_TEST_EXISTING, 'from environment')
  })

  it('does nothing without a file', () => {
    loadEnvFile(path.join(os.tmpdir(), 'companion-missing', '.env'))
    assert.equal(process.env.COMPANION_TEST_SET, undefined)
  })
})
