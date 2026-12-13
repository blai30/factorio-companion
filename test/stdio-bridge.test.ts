import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { describe, it } from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

import { startServer } from '../src/server.ts'
import { testService } from './helpers.ts'

const ENTRY = path.join(import.meta.dirname, '..', 'src', 'index.ts')

describe('stdio bridge', () => {
  it('forwards MCP over stdio to the running app', async () => {
    await using service = testService()
    await using server = await startServer(service, { port: 0 })
    const client = new Client({ name: 'test', version: '1.0.0' })
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [ENTRY, '--stdio'],
          env: { ...process.env, FACTORIO_COMPANION_PORT: new URL(server.url).port } as Record<
            string,
            string
          >,
          stderr: 'pipe',
        })
      )
      const { tools } = await client.listTools()
      assert.ok(tools.some((tool) => tool.name === 'get_game_status'))
    } finally {
      await client.close()
    }
  })

  it("exits with a message when the app isn't running", () => {
    const result = spawnSync(process.execPath, [ENTRY, '--stdio'], {
      env: { ...process.env, FACTORIO_COMPANION_PORT: '1' },
      input: '',
      encoding: 'utf8',
      timeout: 30_000,
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Start factorio-companion first/)
  })
})
