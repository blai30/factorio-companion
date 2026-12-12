// Local web dashboard: serves the built frontend and a small JSON API backed by the same GameService.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { factorioDataDir } from "./config.ts";
import { IconIndex } from "./icons.ts";
import { type GameService, UserError, type RatioRequest } from "./service.ts";

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "web", "dist");
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
};

export type Dashboard = {
  url: string;
  close(): void;
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 1_000_000) throw new UserError("Request too large.");
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function send(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

export function startDashboard(service: GameService, port: number): Promise<Dashboard> {
  const events = new Set<http.ServerResponse>();
  const icons = service.settings.factorioExe ? new IconIndex(factorioDataDir(service.settings.factorioExe)) : null;
  service.onChange(() => {
    for (const res of events) res.write(`data: ${JSON.stringify({ at: Date.now() })}\n\n`);
  });

  const routes: Record<string, (body: Record<string, unknown>) => Promise<unknown>> = {
    "GET /api/latest": async () => service.latest,
    "GET /api/status": async () => service.call("status"),
    "GET /api/overview": async () => service.overview(),
    "POST /api/history/items": async (b) => service.call("history", { ...b, kind: "items" }),
    "POST /api/history/power": async (b) => service.call("history", { ...b, kind: "power" }),
    "GET /api/saves": async () => ({ saves: service.saves(), current: service.backend.describe() }),
    "POST /api/load": async (b) => service.loadSave((b.save_name as string) || null),
    "POST /api/ratios": async (b) => service.ratios(b as unknown as RatioRequest),
    "POST /api/machines": async (b) => service.findMachines(b),
    "POST /api/circuits": async (b) => service.circuits(b),
    "POST /api/map": async (b) => service.map(b),
    "POST /api/logistics": async (b) => service.logistics(b),
    "POST /api/platforms": async (b) => service.platforms(b),
    "POST /api/trains": async (b) => service.trains(b),
    "POST /api/belts": async (b) => service.beltFlow(b),
    "POST /api/production": async (b) => service.call("production", b),
    "GET /api/options": async () => {
      const data = await service.getGameData();
      const products = new Set<string>();
      for (const r of Object.values(data.recipes)) {
        if (r.hidden || r.categories.includes("recycling")) continue;
        for (const p of Array.isArray(r.products) ? r.products : []) products.add(p.name);
      }
      const tags = await service.call("map_tags");
      const status = await service.call("status");
      return {
        items: [...products].sort(),
        machines: Object.entries(data.machines).filter(([, m]) => m.unlocked).map(([n]) => n).sort(),
        modules: Object.entries(data.modules ?? {}).filter(([, m]) => m.unlocked).map(([n]) => n).sort(),
        qualities: data.qualities.map((q) => q.name),
        planets: Object.keys(data.planets ?? {}),
        surfaces: Array.isArray(status.surfaces) ? (status.surfaces as { name: string }[]).map((s) => s.name) : [],
        tags: Array.isArray(tags.tags) ? tags.tags : [],
      };
    },
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    // Only answer requests addressed to localhost, to block DNS-rebinding from other sites.
    const host = (req.headers.host ?? "").split(":")[0];
    if (host !== "127.0.0.1" && host !== "localhost") {
      res.writeHead(403).end();
      return;
    }
    if (url.pathname === "/api/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write(": connected\n\n");
      events.add(res);
      req.on("close", () => events.delete(res));
      return;
    }
    const route = routes[`${req.method} ${url.pathname}`];
    if (route) {
      if (req.method === "POST" && !(req.headers["content-type"] ?? "").includes("application/json")) {
        send(res, 415, { error: "Expected application/json" });
        return;
      }
      try {
        send(res, 200, await route(req.method === "POST" ? await readJson(req) : {}));
      } catch (err) {
        send(res, err instanceof UserError ? 400 : 500, { error: (err as Error).message });
      }
      return;
    }
    const iconMatch = url.pathname.match(/^\/icons\/(technology\/)?([A-Za-z0-9_-]+)\.png$/);
    if (iconMatch?.[2]) {
      const file = iconMatch[1] ? icons?.findTechnology(iconMatch[2]) : icons?.find(iconMatch[2]);
      if (!file) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=86400" });
      fs.createReadStream(file).pipe(res);
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      send(res, 404, { error: "Not found" });
      return;
    }
    const file = path.join(WEB_DIR, path.normalize(url.pathname === "/" ? "index.html" : url.pathname));
    const target = file.startsWith(WEB_DIR) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(WEB_DIR, "index.html");
    if (!fs.existsSync(target)) {
      res.writeHead(503, { "content-type": "text/plain" }).end("Dashboard not built. Run: npm run build");
      return;
    }
    // Vite hashes asset file names, so they never change; index.html must be revalidated to pick up new builds.
    const cacheControl = target.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache";
    res.writeHead(200, { "content-type": MIME[path.extname(target)] ?? "application/octet-stream", "cache-control": cacheControl });
    fs.createReadStream(target).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const actual = (server.address() as { port: number }).port;
      resolve({
        url: `http://127.0.0.1:${actual}/`,
        close: () => {
          for (const res of events) res.end();
          server.close();
        },
      });
    });
  });
}
