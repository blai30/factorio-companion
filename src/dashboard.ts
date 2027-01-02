// Dashboard JSON API and server-sent events, backed by the same GameService as the MCP tools.
import type http from 'node:http'

import { factorioDataDir } from './config.ts'
import { gameLanguage, loadNames } from './locale.ts'
import type { GameService, RatioRequest } from './service.ts'

export type ApiRoute = (body: Record<string, unknown>) => Promise<unknown>

export function apiRoutes(service: GameService): Record<string, ApiRoute> {
  let names: { exe: string; values: Record<string, string> } | null = null
  return {
    'GET /api/names': async () => {
      const exe = service.settings.factorioExe
      if (!exe) return {}
      if (names?.exe !== exe) {
        const dataDir = factorioDataDir(exe)
        const language = gameLanguage(dataDir, service.settings.userDataDir)
        names = { exe, values: loadNames(dataDir, language) }
      }
      return names.values
    },
    'GET /api/latest': async () => service.latest,
    'GET /api/source': async () => service.backend.describe(),
    'GET /api/status': async () => service.call('status'),
    'GET /api/overview': async () => service.overview(),
    'POST /api/history/items': async (b) => service.call('history', { ...b, kind: 'items' }),
    'POST /api/history/power': async (b) => service.call('history', { ...b, kind: 'power' }),
    'POST /api/power': async (b) => service.power(b),
    'POST /api/research': async (b) => service.research(b),
    'POST /api/bottleneck': async (b) => service.bottleneck(b),
    'POST /api/quality': async (b) => service.quality(b),
    'POST /api/defense': async (b) => service.defense(b),
    'POST /api/lifetime': async (b) => service.lifetime(b),
    'POST /api/achievements': async (b) => service.achievements(b),
    'GET /api/settings': async () => service.settingsReport(),
    'POST /api/settings': async (b) => service.updateSettings(b),
    'GET /api/saves': async () => ({ saves: service.saves(), current: service.backend.describe() }),
    'POST /api/load': async (b) => service.loadSave((b.save_name as string) || null),
    'POST /api/ratios': async (b) => service.ratios(b as unknown as RatioRequest),
    'POST /api/machines': async (b) => service.findMachines(b),
    'POST /api/circuits': async (b) => service.circuits(b),
    'POST /api/map': async (b) => service.map(b),
    'POST /api/logistics': async (b) => service.logistics(b),
    'POST /api/platforms': async (b) => service.platforms(b),
    'POST /api/trains': async (b) => service.trains(b),
    'POST /api/belts': async (b) => service.beltFlow(b),
    'POST /api/production': async (b) => service.call('production', b),
    'GET /api/options': async () => {
      const data = await service.getGameData()
      const products = new Set<string>()
      for (const r of Object.values(data.recipes)) {
        if (r.hidden || r.categories.includes('recycling')) continue
        for (const p of Array.isArray(r.products) ? r.products : []) products.add(p.name)
      }
      const tags = await service.call('map_tags')
      const status = await service.call('status')
      // Already in the game's planet order (see all_surfaces in prelude.lua).
      const surfaces = Array.isArray(status.surfaces)
        ? (status.surfaces as { name: string; planet?: string }[])
        : []
      return {
        items: [...products].sort(),
        machines: Object.entries(data.machines)
          .filter(([, m]) => m.unlocked)
          .map(([n]) => n)
          .sort(),
        modules: Object.entries(data.modules ?? {})
          .filter(([, m]) => m.unlocked)
          .map(([n]) => n)
          .sort(),
        qualities: data.qualities.map((q) => q.name),
        planets: surfaces.filter((surface) => surface.planet).map((surface) => surface.name),
        surfaces: surfaces.map((surface) => surface.name),
        tags: Array.isArray(tags.tags) ? tags.tags : [],
      }
    },
  }
}

/** Pushes "the agent looked at something" (unnamed event) and source state changes (`source` event) to the dashboard. */
export function eventStream(service: GameService) {
  const clients = new Set<http.ServerResponse>()
  const broadcast = (event: string | null, data: unknown) => {
    const head = event ? `event: ${event}\n` : ''
    for (const res of clients) res.write(`${head}data: ${JSON.stringify(data)}\n\n`)
  }
  service.onChange(() => broadcast(null, { at: Date.now() }))
  service.onSource((source) => broadcast('source', source))
  return {
    handle(req: http.IncomingMessage, res: http.ServerResponse) {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      })
      res.write(': connected\n\n')
      res.write(`event: source\ndata: ${JSON.stringify(service.backend.describe())}\n\n`)
      clients.add(res)
      req.on('close', () => clients.delete(res))
    },
    close() {
      for (const res of clients) res.end()
      clients.clear()
    },
  }
}
