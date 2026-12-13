import assert from 'node:assert/strict'
import http from 'node:http'
import { after, before, describe, it } from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { type AppServer, startServer } from '../src/server.ts'
import type { GameService } from '../src/service.ts'
import { testService } from './helpers.ts'

async function connect(url: string) {
  const client = new Client({ name: 'test', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL('mcp', url))
  await client.connect(transport)
  return { client, transport }
}

function statusOf(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    http
      .get(url, { headers }, (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      })
      .on('error', reject)
  })
}

describe('server', () => {
  let service: GameService
  let server: AppServer

  before(async () => {
    service = testService()
    server = await startServer(service, { port: 0 })
  })

  after(async () => {
    await server.close()
    service.close()
  })

  it('lists tools over MCP', async () => {
    const { client } = await connect(server.url)
    const { tools } = await client.listTools()
    assert.ok(tools.some((tool) => tool.name === 'get_game_status'))
    await client.close()
  })

  it('keeps a separate session per client', async () => {
    const first = await connect(server.url)
    const second = await connect(server.url)
    assert.ok(first.transport.sessionId)
    assert.notEqual(first.transport.sessionId, second.transport.sessionId)
    assert.ok((await second.client.listTools()).tools.length > 0)
    await first.client.close()
    await second.client.close()
  })

  it('rejects MCP requests without a session', async () => {
    const res = await fetch(new URL('mcp', server.url), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
    assert.equal(res.status, 400)
  })

  it('forgets a session after the client terminates it', async () => {
    const { client, transport } = await connect(server.url)
    const sessionId = transport.sessionId!
    await transport.terminateSession()
    const res = await fetch(new URL('mcp', server.url), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-session-id': sessionId,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
    assert.equal(res.status, 404)
    await client.close()
  })

  it('answers invalid JSON with 400', async () => {
    const res = await fetch(new URL('api/production', server.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    })
    assert.equal(res.status, 400)
    assert.deepEqual(await res.json(), { error: 'Invalid JSON.' })
  })

  it("answers an MCP body that isn't JSON with a parse error", async () => {
    const res = await fetch(new URL('mcp', server.url), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: '{not json',
    })
    assert.equal(res.status, 400)
    assert.deepEqual(await res.json(), {
      jsonrpc: '2.0',
      error: { code: -32700, message: 'Parse error' },
      id: null,
    })
  })

  it('requires a JSON media type on API posts', async () => {
    const res = await fetch(new URL('api/production', server.url), {
      method: 'POST',
      headers: { 'content-type': 'text/plain; note=application/json' },
      body: '{}',
    })
    assert.equal(res.status, 415)
  })

  it('sends the source state when the event stream connects', async () => {
    const controller = new AbortController()
    const res = await fetch(new URL('api/events', server.url), { signal: controller.signal })
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
    let text = ''
    while (!text.includes('event: source')) text += (await reader.read()).value ?? ''
    controller.abort()
    assert.match(text, /event: source\ndata: \{"state":/)
  })

  it('only answers localhost hosts and origins', async () => {
    const source = new URL('api/source', server.url).href
    const port = new URL(server.url).port
    assert.equal(await statusOf(source, {}), 200)
    assert.equal(await statusOf(source, { host: 'evil.example' }), 403)
    assert.equal(await statusOf(source, { origin: 'http://evil.example' }), 403)
    assert.equal(await statusOf(source, { origin: server.url.slice(0, -1) }), 200)
    assert.equal(await statusOf(source, { origin: `http://localhost:${port}` }), 200)
    assert.equal(await statusOf(source, { origin: 'http://localhost:1' }), 403)
  })
})
