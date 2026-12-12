/*
Game backends.

SnapshotBackend copies your newest save into a private working folder and loads that *copy* in a hidden,
headless Factorio server that only listens on localhost. Nothing in your Factorio user-data folder (saves,
mods, settings, blueprints) is ever written to.

LiveBackend talks RCON to a game you host yourself with RCON enabled.
*/
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import dgram from "node:dgram";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { factorioDataDir, modsDir, savesDir, type Settings } from "./config.ts";
import { RconClient, RconError } from "./rcon.ts";
import type { SourceInfo } from "./shared/types.ts";

const LUA_ERROR_PREFIX = "Cannot execute command. Error:";
const LUA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "lua");
const luaCache = new Map<string, string>();

export class GameError extends Error {}

export function loadLua(name: string): string {
  let text = luaCache.get(name);
  if (text === undefined) {
    text = fs.readFileSync(path.join(LUA_DIR, `${name}.lua`), "utf8");
    luaCache.set(name, text);
  }
  return text;
}

export function luaLongString(text: string): string {
  let level = 0;
  while (text.includes(`]${"=".repeat(level)}]`)) level++;
  const eq = "=".repeat(level);
  return `[${eq}[${text}]${eq}]`;
}

export function buildCommand(body: string, args: Record<string, unknown> = {}): string {
  const prelude = loadLua("prelude").replace("__ARGS__", () => luaLongString(JSON.stringify(args)));
  // Factorio only recognizes the command if the first line has content after "/sc ".
  return "/sc " + prelude.trimStart() + "\n" + body;
}

export function parseResponse(raw: string): unknown {
  const text = raw.trim();
  if (text.startsWith(LUA_ERROR_PREFIX)) {
    // Strip the chunk-name noise ('[string "local args = ..."]:40: ') from Lua errors.
    const message = text.slice(LUA_ERROR_PREFIX.length).trim().replace(/^\[string ".*?"\]:\d+:\s*/s, "");
    throw new GameError(message);
  }
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// The first Lua command in a game is swallowed with an "achievements will be disabled, repeat the command"
// warning (logged server-side, empty RCON reply). Send a probe until Lua actually runs.
async function primeLua(client: RconClient): Promise<void> {
  for (let i = 0; i < 3; i++) {
    if ((await client.execute("/sc rcon.print('factorio-agent-ready')")).trim() === "factorio-agent-ready") return;
  }
  throw new GameError("The game did not execute Lua commands over RCON.");
}

export type SaveInfo = {
  path: string;
  name: string;
  mtimeMs: number;
  size: number;
}

export function listSaves(dir: string): SaveInfo[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".zip"))
    .map((f) => {
      const full = path.join(dir, f);
      const st = fs.statSync(full);
      return { path: full, name: f.slice(0, -4), mtimeMs: st.mtimeMs, size: st.size };
    })
    .filter((s) => fs.statSync(s.path).isFile())
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export type Backend = {
  readonly mode: "snapshot" | "live";
  run(script: string, args?: Record<string, unknown>): Promise<unknown>;
  runBody(body: string, args?: Record<string, unknown>): Promise<unknown>;
  describe(): SourceInfo;
  /** Changes whenever the underlying game state is replaced (new save loaded). */
  stateKey(): string;
  close(): void;
}

export class LiveBackend implements Backend {
  readonly mode = "live" as const;
  private client: RconClient;
  private primed = false;
  private settings: Settings;

  constructor(settings: Settings) {
    this.settings = settings;
    this.client = new RconClient(settings.rconHost, settings.rconPort, settings.rconPassword);
  }

  run(script: string, args?: Record<string, unknown>) {
    return this.runBody(loadLua(script), args);
  }

  async runBody(body: string, args?: Record<string, unknown>): Promise<unknown> {
    try {
      if (!this.primed) {
        await primeLua(this.client);
        this.primed = true;
      }
      return parseResponse(await this.client.execute(buildCommand(body, args)));
    } catch (err) {
      if (err instanceof GameError) throw err;
      const { rconHost, rconPort } = this.settings;
      throw new GameError(
        `Could not reach the game over RCON at ${rconHost}:${rconPort} (${(err as Error).message}). ` +
          "Live mode needs a game hosted with RCON enabled; see the README.",
      );
    }
  }

  describe(): SourceInfo {
    return { mode: "live", rcon: `${this.settings.rconHost}:${this.settings.rconPort}` };
  }

  stateKey() {
    return "live";
  }

  close() {
    this.client.close();
  }
}

async function freePort(kind: "tcp" | "udp"): Promise<number> {
  if (kind === "tcp") {
    return new Promise((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const port = (server.address() as net.AddressInfo).port;
        server.close(() => resolve(port));
      });
    });
  }
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");
    socket.once("error", reject);
    socket.bind(0, "127.0.0.1", () => {
      const port = socket.address().port;
      socket.close(() => resolve(port));
    });
  });
}

function copyIfChanged(src: string, dst: string): void {
  if (fs.existsSync(dst)) {
    const s = fs.statSync(src);
    const d = fs.statSync(dst);
    if (s.size === d.size && Math.trunc(s.mtimeMs / 1000) === Math.trunc(d.mtimeMs / 1000)) return;
  }
  fs.copyFileSync(src, dst);
  const s = fs.statSync(src);
  fs.utimesSync(dst, s.atime, s.mtime);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export class SnapshotBackend implements Backend {
  readonly mode = "snapshot" as const;
  private settings: Settings;
  private home: string;
  private proc: ChildProcess | null = null;
  private client: RconClient | null = null;
  loaded: SaveInfo | null = null;
  pinnedSave: string | null = null;
  // Serializes start/stop/queries so concurrent callers (MCP + dashboard) never race a reload.
  private chain: Promise<unknown> = Promise.resolve();

  constructor(settings: Settings) {
    this.settings = settings;
    this.home = path.resolve(settings.agentHome);
    // Safety: the working folder must never be (or be inside) the real Factorio user-data folder.
    if (isInside(this.home, path.resolve(settings.userDataDir))) {
      throw new GameError(`Refusing to use ${this.home} as the agent folder because it is inside your Factorio data folder.`);
    }
  }

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.chain.then(fn, fn);
    this.chain = result.catch(() => undefined);
    return result;
  }

  private get pidFile() {
    return path.join(this.home, "server.pid");
  }

  private killStale(): void {
    if (!fs.existsSync(this.pidFile)) return;
    const pid = Number(fs.readFileSync(this.pidFile, "utf8").trim());
    if (pid) {
      try {
        if (process.platform === "win32") {
          const out = execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8" }).toLowerCase();
          if (out.includes("factorio")) execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
        } else {
          const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
          if (cmdline.includes("factorio")) process.kill(pid, "SIGKILL");
        }
      } catch {
        // Process already gone.
      }
    }
    fs.rmSync(this.pidFile, { force: true });
  }

  private pickSave(): SaveInfo {
    const saves = listSaves(savesDir(this.settings));
    if (saves.length === 0) throw new GameError(`No saves found in ${savesDir(this.settings)}.`);
    if (this.pinnedSave) {
      const match = saves.find((s) => s.name === this.pinnedSave);
      if (!match) throw new GameError(`Save '${this.pinnedSave}' not found. Available: ${saves.slice(0, 15).map((s) => s.name).join(", ")}`);
      return match;
    }
    return saves[0]!;
  }

  private async prepareRuntime(save: SaveInfo): Promise<string> {
    const exe = this.settings.factorioExe;
    if (!exe || !fs.existsSync(exe)) throw new GameError("Could not find factorio.exe. Set FACTORIO_EXE to its full path.");
    fs.mkdirSync(path.join(this.home, "saves"), { recursive: true });
    const mods = path.join(this.home, "mods");
    fs.mkdirSync(mods, { recursive: true });

    // Copy (never link) mod configuration and any third-party mod zips so the snapshot matches your game.
    const userMods = modsDir(this.settings);
    if (fs.existsSync(userMods)) {
      for (const name of fs.readdirSync(userMods)) {
        const full = path.join(userMods, name);
        if (fs.statSync(full).isFile() && (name.endsWith(".zip") || name === "mod-list.json" || name === "mod-settings.dat")) {
          copyIfChanged(full, path.join(mods, name));
        }
      }
    }

    const dataDir = factorioDataDir(exe);
    fs.writeFileSync(
      path.join(this.home, "config.ini"),
      `[path]\nread-data=${dataDir.replaceAll("\\", "/")}\nwrite-data=${this.home.replaceAll("\\", "/")}\n`,
    );
    const template = JSON.parse(fs.readFileSync(path.join(dataDir, "server-settings.example.json"), "utf8"));
    Object.assign(template, {
      name: "factorio-agent snapshot",
      description: "Private read-only analysis copy",
      visibility: { public: false, lan: false },
      require_user_verification: false,
      max_players: 1,
      game_password: crypto.randomBytes(16).toString("hex"),
      auto_pause: false,
      autosave_interval: 0,
      autosave_slots: 0,
      only_admins_can_pause_the_game: true,
    });
    fs.writeFileSync(path.join(this.home, "server-settings.json"), JSON.stringify(template, null, 2));

    // Don't copy a save Factorio is still writing: wait until its size/mtime stop changing.
    for (let i = 0; i < 30; i++) {
      const first = fs.statSync(save.path);
      await sleep(500);
      const second = fs.statSync(save.path);
      if (first.size === second.size && first.mtimeMs === second.mtimeMs && Date.now() - second.mtimeMs > 1000) break;
    }
    const snapshot = path.join(this.home, "saves", "snapshot.zip");
    const tmp = snapshot + ".tmp";
    fs.copyFileSync(save.path, tmp);
    fs.renameSync(tmp, snapshot);
    return snapshot;
  }

  private async start(save: SaveInfo): Promise<void> {
    this.stop();
    this.killStale();
    const snapshot = await this.prepareRuntime(save);
    const gamePort = await freePort("udp");
    const rconPort = await freePort("tcp");
    const password = crypto.randomBytes(24).toString("base64url");
    const logPath = path.join(this.home, "server.log");
    const logFd = fs.openSync(logPath, "w");
    console.error(`[factorio-agent] Starting headless snapshot server for ${path.basename(save.path)}`);
    const proc = spawn(
      this.settings.factorioExe!,
      [
        "--config", path.join(this.home, "config.ini"),
        "--mod-directory", path.join(this.home, "mods"),
        "--start-server", snapshot,
        "--server-settings", path.join(this.home, "server-settings.json"),
        "--bind", `127.0.0.1:${gamePort}`,
        "--rcon-bind", `127.0.0.1:${rconPort}`,
        "--rcon-password", password,
        "--disable-audio",
      ],
      { cwd: this.home, stdio: ["ignore", logFd, logFd], windowsHide: true },
    );
    fs.closeSync(logFd);
    this.proc = proc;
    try {
      // Keep the analysis server from competing with the game the user is playing.
      if (proc.pid) os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // Non-fatal.
    }
    fs.writeFileSync(this.pidFile, String(proc.pid));

    const deadline = Date.now() + this.settings.startupTimeoutMs;
    const client = new RconClient("127.0.0.1", rconPort, password);
    for (;;) {
      if (proc.exitCode !== null) {
        const tail = fs.readFileSync(logPath, "utf8").slice(-2500);
        throw new GameError(`The headless Factorio server exited while loading the save. Log tail:\n${tail}`);
      }
      try {
        await client.connect();
        break;
      } catch {
        if (Date.now() > deadline) {
          this.stop();
          throw new GameError("Timed out waiting for the headless Factorio server to load the save.");
        }
        await sleep(500);
      }
    }
    this.client = client;
    await primeLua(client);
    // Freeze the simulation so every query sees the save exactly as it was written.
    await client.execute("/sc game.tick_paused = true");
    if (parseResponse(await client.execute("/sc rcon.print(tostring(game.tick_paused))")) !== true) {
      this.stop();
      throw new GameError("Could not pause the snapshot server.");
    }
    this.loaded = save;
  }

  private stop(): void {
    this.client?.close();
    this.client = null;
    if (this.proc && this.proc.exitCode === null) this.proc.kill("SIGKILL");
    this.proc = null;
    fs.rmSync(this.pidFile, { force: true });
  }

  private async ensureReadyUnlocked(forceReload = false): Promise<void> {
    const target = this.pickSave();
    const running = this.proc !== null && this.proc.exitCode === null;
    const stale = this.loaded === null || target.path !== this.loaded.path || target.mtimeMs > this.loaded.mtimeMs;
    if (forceReload || !running || (stale && (this.settings.autoRefresh || this.loaded === null))) {
      await this.start(target);
    }
  }

  ensureReady(forceReload = false): Promise<void> {
    return this.locked(() => this.ensureReadyUnlocked(forceReload));
  }

  load(saveName: string | null): Promise<SourceInfo> {
    return this.locked(async () => {
      this.pinnedSave = saveName || null;
      await this.ensureReadyUnlocked(true);
      return this.describe();
    });
  }

  run(script: string, args?: Record<string, unknown>) {
    return this.runBody(loadLua(script), args);
  }

  runBody(body: string, args?: Record<string, unknown>): Promise<unknown> {
    return this.locked(async () => {
      await this.ensureReadyUnlocked();
      const command = buildCommand(body, args);
      try {
        return parseResponse(await this.client!.execute(command));
      } catch (err) {
        if (!(err instanceof RconError) && !(err as NodeJS.ErrnoException).code) throw err;
        await this.start(this.pickSave());
        return parseResponse(await this.client!.execute(command));
      }
    });
  }

  describe(): SourceInfo {
    const info: SourceInfo = { mode: "snapshot", agent_folder: this.home };
    if (this.loaded) {
      info.save = this.loaded.name;
      info.save_written = new Date(this.loaded.mtimeMs).toLocaleString();
      info.save_age_minutes = Math.round((Date.now() - this.loaded.mtimeMs) / 6000) / 10;
      info.pinned = this.pinnedSave !== null;
    }
    const newest = listSaves(savesDir(this.settings))[0];
    if (newest && this.loaded && newest.mtimeMs > this.loaded.mtimeMs && !this.pinnedSave) {
      info.newer_save_available = newest.name;
    }
    return info;
  }

  stateKey(): string {
    return this.loaded ? `${this.loaded.path}:${this.loaded.mtimeMs}` : "none";
  }

  close(): void {
    this.stop();
  }
}

export function createBackend(settings: Settings): Backend {
  return settings.mode === "live" ? new LiveBackend(settings) : new SnapshotBackend(settings);
}
