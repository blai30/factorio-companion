// HTTP server for the companion app: dashboard, JSON API, server-sent events, and MCP over Streamable HTTP.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'

import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import type { ViteDevServer } from 'vite'

import { factorioDataDir } from './config.ts'
import { apiRoutes, eventStream } from './dashboard.ts'
import { IconIndex } from './icons.ts'
import { buildMcpServer } from './mcp.ts'
import { type GameService, UserError } from './service.ts'

export const WEB_ROOT = path.resolve(import.meta.dirname, '..', 'web')
export const VITE_CONFIG = path.resolve(import.meta.dirname, '..', 'vite.config.ts')
const WEB_DIST = path.join(WEB_ROOT, 'dist')
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost'])
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
}

export type ServerOptions = { port: number; dev?: boolean }

export type AppServer = {
  url: string
  close(): Promise<void>
  [Symbol.asyncDispose](): Promise<void>
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > 1_000_000) throw new UserError('Request too large.')
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const text = await readBody(req)
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw new UserError('Invalid JSON.')
  }
}

// The media type without parameters, eg. "application/json" for "Application/JSON; charset=utf-8".
function mimeEssence(contentType: string | undefined): string {
  return (contentType ?? '').split(';')[0]!.trim().toLowerCase()
}

function send(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

function hostnameOf(value: string | undefined): string | null {
  if (!value) return null
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname
  } catch {
    return null
  }
}

// Blocks DNS rebinding and cross-site calls: only localhost may address the server, and only its own pages may call it.
function isLocalRequest(req: http.IncomingMessage, origins: string[]): boolean {
  if (!LOCAL_HOSTS.has(hostnameOf(req.headers.host) ?? '')) return false
  const origin = req.headers.origin
  return origin === undefined || origins.includes(origin)
}

/** One Streamable HTTP transport and McpServer per session, all sharing the same GameService. */
function mcpEndpoint(service: GameService, dashboardUrl: () => string) {
  const sessions = new Map<string, StreamableHTTPServerTransport>()
  return {
    async handle(req: http.IncomingMessage, res: http.ServerResponse) {
      const sessionId = req.headers['mcp-session-id']
      let body: unknown
      if (req.method === 'POST') {
        const text = await readBody(req)
        try {
          body = JSON.parse(text)
        } catch {
          send(res, 400, {
            jsonrpc: '2.0',
            error: { code: -32700, message: 'Parse error' },
            id: null,
          })
          return
        }
      }
      let transport = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined
      if (!transport) {
        if (sessionId !== undefined || !isInitializeRequest(body)) {
          send(res, sessionId === undefined ? 400 : 404, {
            jsonrpc: '2.0',
            error: {
              code: -32000,
              message: 'No valid MCP session. Send an initialize request first.',
            },
            id: null,
          })
          return
        }
        const created = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (id) => {
            sessions.set(id, created)
          },
          onsessionclosed: (id) => {
            sessions.delete(id)
          },
        })
        created.onclose = () => {
          if (created.sessionId) sessions.delete(created.sessionId)
        }
        await buildMcpServer(service, dashboardUrl()).connect(created)
        transport = created
      }
      await transport.handleRequest(req, res, body)
    },
    async close() {
      await Promise.all([...sessions.values()].map((transport) => transport.close()))
      sessions.clear()
    },
  }
}

function serveStatic(pathname: string, res: http.ServerResponse) {
  const file = path.join(WEB_DIST, path.normalize(pathname === '/' ? 'index.html' : pathname))
  const target =
    file.startsWith(WEB_DIST) && fs.existsSync(file) && fs.statSync(file).isFile()
      ? file
      : path.join(WEB_DIST, 'index.html')
  if (!fs.existsSync(target)) {
    res.writeHead(503, { 'content-type': 'text/plain' }).end('Dashboard not built. Run: pnpm build')
    return
  }
  // Vite hashes asset file names, so they never change; index.html must be revalidated to pick up new builds.
  const cacheControl = target.includes(`${path.sep}assets${path.sep}`)
    ? 'public, max-age=31536000, immutable'
    : 'no-cache'
  res.writeHead(200, {
    'content-type': MIME[path.extname(target)] ?? 'application/octet-stream',
    'cache-control': cacheControl,
  })
  fs.createReadStream(target).pipe(res)
}

export async function startServer(
  service: GameService,
  { port, dev = false }: ServerOptions
): Promise<AppServer> {
  const server = http.createServer()
  let url = ''
  let origins: string[] = []
  let vite: ViteDevServer | null = null
  const routes = apiRoutes(service)
  const events = eventStream(service)
  const mcp = mcpEndpoint(service, () => url)
  let iconCache: { exe: string; index: IconIndex } | null = null
  const iconIndex = () => {
    const exe = service.settings.factorioExe
    if (!exe) return null
    if (iconCache?.exe !== exe) iconCache = { exe, index: new IconIndex(factorioDataDir(exe)) }
    return iconCache.index
  }

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    if (!isLocalRequest(req, origins)) {
      res.writeHead(403).end()
      return
    }
    const { pathname } = new URL(req.url ?? '/', 'http://localhost')
    if (pathname === '/mcp') return mcp.handle(req, res)
    if (pathname === '/api/events') return events.handle(req, res)
    const route = routes[`${req.method} ${pathname}`]
    if (route) {
      if (
        req.method === 'POST' &&
        mimeEssence(req.headers['content-type']) !== 'application/json'
      ) {
        send(res, 415, { error: 'Expected application/json' })
        return
      }
      const body = req.method === 'POST' ? ((await readJson(req)) as Record<string, unknown>) : {}
      send(res, 200, await route(body))
      return
    }
    const iconMatch = pathname.match(
      /^\/icons\/(?:(technology|achievement)\/)?([A-Za-z0-9_-]+)\.png$/
    )
    if (iconMatch?.[2]) {
      const [, folder, name] = iconMatch
      const icons = iconIndex()
      const file =
        folder === 'technology'
          ? icons?.findTechnology(name)
          : folder === 'achievement'
            ? icons?.findAchievement(name)
            : icons?.find(name)
      if (!file) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' })
      fs.createReadStream(file).pipe(res)
      return
    }
    if (pathname.startsWith('/api/')) {
      send(res, 404, { error: 'Not found' })
      return
    }
    if (vite) vite.middlewares(req, res)
    else serveStatic(pathname, res)
  }

  server.on('request', (req, res) => {
    handle(req, res).catch((err: Error) => {
      if (res.headersSent) res.end()
      else send(res, err instanceof UserError ? 400 : 500, { error: err.message })
    })
  })

  // Created before listening so no request falls through to web/dist.
  if (dev) {
    const { createServer } = await import('vite')
    vite = await createServer({
      configFile: VITE_CONFIG,
      appType: 'spa',
      // Hot reload websocket on the same server and port.
      server: { middlewareMode: true, ws: { server } },
    })
  }

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
  } catch (err) {
    await vite?.close()
    throw err
  }
  const actualPort = (server.address() as AddressInfo).port
  url = `http://127.0.0.1:${actualPort}/`
  origins = [url.slice(0, -1), `http://localhost:${actualPort}`]

  const close = async () => {
    events.close()
    await mcp.close()
    await vite?.close()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  return { url, close, [Symbol.asyncDispose]: close }
}
