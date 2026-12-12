#!/usr/bin/env node
// Entry point: MCP server over stdio, plus the local dashboard.
//   factorio-agent              run the MCP server (what Claude/VS Code launch) + dashboard
//   factorio-agent --dashboard  run only the dashboard, e.g. to explore without an agent
//   factorio-agent --check      load the newest save, print a summary and exit
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { settingsFromEnv } from "./config.ts";
import { startDashboard, type Dashboard } from "./dashboard.ts";
import { buildMcpServer } from "./mcp.ts";
import { GameService } from "./service.ts";

async function main() {
  const argv = process.argv.slice(2);
  const settings = settingsFromEnv();
  const service = new GameService(settings);
  const shutdown = () => {
    service.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.on("exit", () => service.close());

  if (argv.includes("--check")) {
    try {
      const status = await service.call("status");
      console.log(JSON.stringify(status, null, 2).slice(0, 4000));
    } finally {
      service.close();
    }
    return;
  }

  let dashboard: Dashboard | null = null;
  if (settings.dashboard || argv.includes("--dashboard")) {
    try {
      dashboard = await startDashboard(service, settings.dashboardPort);
      console.error(`[factorio-agent] Dashboard: ${dashboard.url}`);
    } catch (err) {
      // Another instance (e.g. a second agent) may already own the port; the MCP tools still work.
      console.error(`[factorio-agent] Dashboard not started: ${(err as Error).message}`);
    }
  }

  if (argv.includes("--dashboard")) {
    if (!dashboard) process.exit(1);
    return;
  }

  const server = buildMcpServer(service, dashboard);
  const transport = new StdioServerTransport();
  transport.onclose = shutdown;
  await server.connect(transport);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
