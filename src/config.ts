// Locates the Factorio install and user data directories and reads agent settings from the environment.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EXE_RELATIVE = path.join("bin", "x64", "factorio.exe");

function registrySteamPaths(): string[] {
  if (process.platform !== "win32") return [];
  const result: string[] = [];
  for (const [key, value] of [
    ["HKCU\\Software\\Valve\\Steam", "SteamPath"],
    ["HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam", "InstallPath"],
  ] as const) {
    try {
      const out = execFileSync("reg", ["query", key, "/v", value], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      const match = out.match(/REG_SZ\s+(.+)/);
      if (match?.[1]) result.push(match[1].trim());
    } catch {
      // Key not present.
    }
  }
  return result;
}

function steamLibraries(): string[] {
  const roots =
    process.platform === "win32"
      ? [...registrySteamPaths(), "C:\\Program Files (x86)\\Steam"]
      : [path.join(os.homedir(), ".steam", "steam"), path.join(os.homedir(), ".local", "share", "Steam")];
  const libraries: string[] = [];
  for (const root of roots) {
    libraries.push(root);
    const vdf = path.join(root, "steamapps", "libraryfolders.vdf");
    if (fs.existsSync(vdf)) {
      const text = fs.readFileSync(vdf, "utf8");
      for (const match of text.matchAll(/"path"\s+"([^"]+)"/g)) {
        if (match[1]) libraries.push(match[1].replaceAll("\\\\", "\\"));
      }
    }
  }
  return [...new Set(libraries.map((l) => path.normalize(l)))];
}

export function findFactorioExe(): string | null {
  if (process.env.FACTORIO_EXE) return process.env.FACTORIO_EXE;
  const candidates = [
    ...steamLibraries().map((lib) => path.join(lib, "steamapps", "common", "Factorio", EXE_RELATIVE)),
    path.join("C:\\Program Files\\Factorio", EXE_RELATIVE),
    path.join("C:\\Program Files (x86)\\Factorio", EXE_RELATIVE),
  ];
  return candidates.find((c) => fs.existsSync(c)) ?? null;
}

function defaultUserDataDir(): string {
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "Factorio");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "factorio");
  return path.join(os.homedir(), ".factorio");
}

function defaultAgentHome(): string {
  if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "factorio-agent");
  return path.join(os.homedir(), ".cache", "factorio-agent");
}

export type Settings = {
  mode: "snapshot" | "live";
  factorioExe: string | null;
  userDataDir: string;
  agentHome: string;
  autoRefresh: boolean;
  startupTimeoutMs: number;
  rconHost: string;
  rconPort: number;
  rconPassword: string;
  allowLiveLua: boolean;
  dashboardPort: number;
  dashboard: boolean;
}

function flag(name: string, fallback: boolean): boolean {
  const value = process.env[name];
  if (value === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

export function settingsFromEnv(overrides: Partial<Settings> = {}): Settings {
  const mode = (process.env.FACTORIO_AGENT_MODE ?? "snapshot").trim().toLowerCase();
  if (mode !== "snapshot" && mode !== "live") throw new Error("FACTORIO_AGENT_MODE must be 'snapshot' or 'live'");
  return {
    mode,
    factorioExe: findFactorioExe(),
    userDataDir: process.env.FACTORIO_USER_DATA_DIR ?? defaultUserDataDir(),
    agentHome: process.env.FACTORIO_AGENT_HOME ?? defaultAgentHome(),
    autoRefresh: flag("FACTORIO_AGENT_AUTO_REFRESH", true),
    startupTimeoutMs: Number(process.env.FACTORIO_AGENT_STARTUP_TIMEOUT ?? 300) * 1000,
    rconHost: process.env.FACTORIO_RCON_HOST ?? "127.0.0.1",
    rconPort: Number(process.env.FACTORIO_RCON_PORT ?? 27015),
    rconPassword: process.env.FACTORIO_RCON_PASSWORD ?? "",
    allowLiveLua: flag("FACTORIO_AGENT_ALLOW_LIVE_LUA", false),
    dashboardPort: Number(process.env.FACTORIO_AGENT_DASHBOARD_PORT ?? 7323),
    dashboard: flag("FACTORIO_AGENT_DASHBOARD", true),
    ...overrides,
  };
}

export const savesDir = (s: Settings) => path.join(s.userDataDir, "saves");
export const modsDir = (s: Settings) => path.join(s.userDataDir, "mods");
/** The install's `data` folder (base game and official expansion graphics/prototypes). */
export const factorioDataDir = (exe: string) => path.resolve(path.dirname(exe), "..", "..", "data");
