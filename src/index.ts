#!/usr/bin/env node
// Entry point for the companion app.
//   node src/index.ts          dashboard, JSON API, and MCP at http://127.0.0.1:7323
//   node src/index.ts --check  load the newest save, print a summary, and exit
//   node src/index.ts --dev    same, with the dashboard served by Vite (hot reload)
//   node src/index.ts --stdio  stdio bridge to a running app's /mcp, for clients without HTTP MCP support
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { loadEnvFile, settingsFromEnv } from './config.ts'
import { startServer, VITE_CONFIG, WEB_ROOT } from './server.ts'
import { GameService } from './service.ts'
import { runStdioBridge } from './stdio-bridge.ts'

// Builds the dashboard when web/dist is missing or older than any of its sources.
async function buildDashboardIfStale(): Promise<void> {
  const built =
    fs.statSync(path.join(WEB_ROOT, 'dist', 'index.html'), { throwIfNoEntry: false })?.mtimeMs ?? 0
  const sources = [
    VITE_CONFIG,
    ...fs
      .globSync(['index.html', 'src/**/*'], { cwd: WEB_ROOT })
      .map((file) => path.join(WEB_ROOT, file)),
  ]
  if (sources.every((file) => fs.statSync(file).mtimeMs <= built)) return
  console.error('[factorio-companion] Building the dashboard...')
  const { build } = await import('vite')
  await build({ configFile: VITE_CONFIG, logLevel: 'warn' })
}

async function main() {
  const { values } = parseArgs({
    options: { check: { type: 'boolean' }, dev: { type: 'boolean' }, stdio: { type: 'boolean' } },
  })
  loadEnvFile()
  const settings = settingsFromEnv()
  if (values.stdio) return runStdioBridge(new URL(`http://127.0.0.1:${settings.port}/`))
  await using service = new GameService(settings)
  // Kill the headless copy even on a hard exit.
  process.on('exit', () => service.close())

  if (values.check) {
    console.log(JSON.stringify(await service.call('status'), null, 2).slice(0, 4000))
    return
  }

  if (!values.dev) await buildDashboardIfStale()
  await using server = await startServer(service, { port: settings.port, dev: values.dev ?? false })
  service.start()
  console.error(`[factorio-companion] Running at ${server.url} (MCP: ${server.url}mcp)`)
  // SIGHUP and SIGBREAK cover closing the Windows console and Ctrl+Break.
  await new Promise<void>((resolve) => {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const)
      process.once(signal, () => resolve())
  })
}

main().catch((err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      '[factorio-companion] The port is already in use. Is factorio-companion already running? Set FACTORIO_COMPANION_PORT to use another port.'
    )
  } else {
    console.error(err)
  }
  process.exitCode = 1
})
