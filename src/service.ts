// Game operations shared by the MCP tools and the dashboard API.
import fs from 'node:fs'

import { accountPaths, readAccount } from './account.ts'
import { buildAchievementsReport, type RawAchievementsReport } from './achievements.ts'
import { GameError, listSaves, SnapshotBackend } from './backend.ts'
import { buildBeltReport, type RawLayout, type RawSample, type SamplePair } from './belts.ts'
import { buildBottleneckReport, type RawBottleneckReport } from './bottleneck.ts'
import {
  Calculator,
  CalcError,
  type FactorySetup,
  type GameData,
  type SolveOptions,
} from './calc.ts'
import {
  APP_VERSION,
  factorioDataDir,
  readUserSettings,
  resolveUserSettings,
  savesDir,
  type Settings,
  userSettingsSchema,
  writeUserSettings,
} from './config.ts'
import { buildDefenseReport, type RawDefenseReport } from './defense.ts'
import { buildLifetimeReport, type RawLifetimeReport } from './lifetime.ts'
import { type AchievementText, gameLanguage, loadAchievementText } from './locale.ts'
import { buildLogisticsReport, type RawLogisticsReport } from './logistics.ts'
import { buildPlatformsReport, type RawPlatformsReport } from './platforms.ts'
import { buildPowerReport, type RawPowerReport } from './power.ts'
import { buildQualityReport, type RawQualityReport } from './quality.ts'
import { buildResearchReport, type RawResearchReport } from './research.ts'
import {
  type AchievementsReport,
  asArray,
  type BeltReport,
  type BottleneckReport,
  type CircuitReport,
  type DefenseReport,
  type GameStatus,
  type LifetimeReport,
  type LogisticsReport,
  type MachineGroup,
  type MachineSetup,
  type MapReport,
  type Overview,
  type PlatformsReport,
  type PowerReport,
  type ProductionRow,
  type QualityReport,
  type ResearchReport,
  type SettingsReport,
  type SolveResult,
  type SourceInfo,
  type TrainsReport,
} from './shared/types.ts'
import { buildTrainsReport, type RawTrainsReport } from './trains.ts'
import { watchSaves } from './watcher.ts'

export class UserError extends Error {}

/** How long an advance may go without a new tick before it counts as stuck. */
const ADVANCE_STALL_MS = 30_000
// Drops back to normal speed once the requested ticks have run.
const ADVANCE_POLL = `if game.ticks_to_run == 0 then game.speed = 1 end
out { tick = game.tick, remaining = game.ticks_to_run }`

export type RatioRequest = {
  targets: Record<string, number>
  machine_defaults?: MachineSetup | undefined
  recipe_setups?: Record<string, MachineSetup> | undefined
  use_factory_setups?: boolean | undefined
  recipe_choices?: Record<string, string> | undefined
  raw_items?: string[] | undefined
  planet?: string | undefined
  drill?: string | undefined
}

/** What the agent looked at most recently, so the dashboard can show it. */
export type Latest = {
  ratios?: { request: RatioRequest; result: SolveResult; at: number }
  machines?: { request: Record<string, unknown>; result: { groups: MachineGroup[] }; at: number }
  circuits?: { request: Record<string, unknown>; result: CircuitReport; at: number }
  map?: { request: Record<string, unknown>; result: MapReport; at: number }
  logistics?: { request: Record<string, unknown>; result: LogisticsReport; at: number }
  platforms?: { request: Record<string, unknown>; result: PlatformsReport; at: number }
  trains?: { request: Record<string, unknown>; result: TrainsReport; at: number }
  belts?: { request: Record<string, unknown>; result: BeltReport; at: number }
  power?: { request: Record<string, unknown>; result: PowerReport; at: number }
  research?: { request: Record<string, unknown>; result: ResearchReport; at: number }
  bottleneck?: { request: Record<string, unknown>; result: BottleneckReport; at: number }
  quality?: { request: Record<string, unknown>; result: QualityReport; at: number }
  defense?: { request: Record<string, unknown>; result: DefenseReport; at: number }
  lifetime?: { request: Record<string, unknown>; result: LifetimeReport; at: number }
  achievements?: { request: Record<string, unknown>; result: AchievementsReport; at: number }
}

const clean = (args: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined && v !== null))

export class GameService {
  readonly backend: SnapshotBackend
  readonly settings: Settings
  readonly latest: Latest = {}
  private gameData: { key: string; data: GameData } | null = null
  private achievementText: AchievementText | null = null
  private listeners = new Set<() => void>()
  private sourceListeners = new Set<(source: SourceInfo) => void>()
  private started = false
  private watcher: { dir: string; abort: AbortController } | null = null

  constructor(settings: Settings) {
    this.settings = settings
    this.backend = new SnapshotBackend(settings, () => this.emitSource())
  }

  onSource(listener: (source: SourceInfo) => void): () => void {
    this.sourceListeners.add(listener)
    return () => this.sourceListeners.delete(listener)
  }

  private emitSource(): void {
    const source = this.backend.describe()
    for (const listener of this.sourceListeners) listener(source)
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private remember<K extends keyof Latest>(key: K, value: NonNullable<Latest[K]>) {
    this.latest[key] = value
    for (const l of this.listeners) l()
  }

  /** Loads the save to watch now and checks for a newer one whenever the saves folder changes. */
  start(): void {
    this.started = true
    this.watchSaves()
    void this.refresh()
  }

  private refresh(): Promise<void> {
    // Failures already show up in the source state.
    return this.backend.ensureReady().catch(() => undefined)
  }

  private watchSaves(): void {
    const dir = savesDir(this.settings)
    if (!this.started || this.watcher?.dir === dir || !fs.existsSync(dir)) return
    this.watcher?.abort.abort()
    const watcher = { dir, abort: new AbortController() }
    this.watcher = watcher
    watchSaves(dir, { signal: watcher.abort.signal, onChange: () => void this.refresh() })
      .catch((err: Error) =>
        console.error(`[factorio-companion] Save watcher stopped: ${err.message}`)
      )
      .finally(() => {
        if (this.watcher === watcher) this.watcher = null
      })
  }

  async call(script: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    // The saves folder may not have existed at startup.
    this.watchSaves()
    try {
      const result = await this.backend.run(script, clean(args))
      if (result && typeof result === 'object' && !Array.isArray(result)) {
        const obj = result as Record<string, unknown>
        obj._source = this.backend.describe()
        return obj
      }
      return { value: result, _source: this.backend.describe() }
    } catch (err) {
      if (err instanceof GameError) throw new UserError(err.message)
      throw err
    }
  }

  /** Runs the paused copy forward as fast as it can and waits until it has advanced. */
  async advanceTicks(ticks: number) {
    const start = (await this.call('advance', { ticks })) as unknown as { started_at_tick: number }
    const loadCount = this.backend.loadCount
    const save = this.backend.stateKey()
    let lastTick = start.started_at_tick
    let lastProgress = Date.now()
    while (Date.now() - lastProgress < ADVANCE_STALL_MS) {
      const now = (await this.backend.runBody(ADVANCE_POLL)) as { tick: number; remaining: number }
      // A replaced copy is back at its save's tick and paused, so the requested ticks will never run.
      if (this.backend.loadCount !== loadCount)
        throw new UserError(
          this.backend.stateKey() === save
            ? 'The game copy crashed while advancing and was reloaded from the save, so earlier changes to it are gone. An error in a script handler registered with run_lua can cause this.'
            : 'A different save was loaded while advancing, so the copy was reset to it. Advance again if you still need to.'
        )
      if (now.remaining === 0) return { tick: now.tick, advanced: now.tick - start.started_at_tick }
      if (now.tick > lastTick) {
        lastTick = now.tick
        lastProgress = Date.now()
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    await this.backend.runBody('game.ticks_to_run = 0 game.speed = 1')
    throw new UserError('The simulation stopped advancing.')
  }

  async getGameData(): Promise<GameData> {
    await this.backend.ensureReady()
    const key = this.backend.stateKey()
    if (this.gameData?.key === key) return this.gameData.data
    const data = (await this.backend.run('game_data')) as GameData
    this.gameData = { key: this.backend.stateKey(), data }
    return data
  }

  invalidate(): void {
    this.gameData = null
  }

  async calculator(): Promise<Calculator> {
    return new Calculator(await this.getGameData())
  }

  async findMachines(args: Record<string, unknown>) {
    const result = await this.call('machines', args)
    this.remember('machines', {
      request: args,
      result: result as unknown as { groups: MachineGroup[] },
      at: Date.now(),
    })
    return result
  }

  async circuits(args: Record<string, unknown>) {
    const result = await this.call('circuits', args)
    this.remember('circuits', {
      request: args,
      result: result as unknown as CircuitReport,
      at: Date.now(),
    })
    return result
  }

  async map(args: Record<string, unknown>) {
    const result = await this.call('map', args)
    this.remember('map', { request: args, result: result as unknown as MapReport, at: Date.now() })
    return result
  }

  async logistics(args: Record<string, unknown>) {
    const raw = await this.call('logistics', args)
    const report = buildLogisticsReport(raw as unknown as RawLogisticsReport)
    this.remember('logistics', { request: args, result: report, at: Date.now() })
    return { ...report, _source: raw._source }
  }

  async platforms(args: Record<string, unknown>) {
    const raw = await this.call('platforms', args)
    const report = buildPlatformsReport(raw as unknown as RawPlatformsReport)
    this.remember('platforms', { request: args, result: report, at: Date.now() })
    return { ...report, _source: raw._source }
  }

  async trains(args: Record<string, unknown>) {
    const raw = await this.call('trains', args)
    const report = buildTrainsReport(raw as unknown as RawTrainsReport)
    this.remember('trains', { request: args, result: report, at: Date.now() })
    return { ...report, _source: raw._source }
  }

  async power(args: Record<string, unknown>) {
    const raw = await this.call('power', args)
    const report = buildPowerReport(raw as unknown as RawPowerReport)
    this.remember('power', { request: args, result: report, at: Date.now() })
    return { ...report, _source: raw._source }
  }

  async research(args: Record<string, unknown>) {
    const raw = await this.call('research', args)
    const report = buildResearchReport(raw as unknown as RawResearchReport)
    this.remember('research', { request: args, result: report, at: Date.now() })
    return { ...report, _source: raw._source }
  }

  /** Why research (the default target) or an item is slow, traced down to a root cause. */
  async bottleneck(args: Record<string, unknown>) {
    const item = typeof args.target === 'string' && args.target !== '' ? args.target : 'research'
    const rate = args.rate === undefined || args.rate === null ? undefined : Number(args.rate)
    if (rate !== undefined && !(rate > 0)) {
      throw new UserError('rate must be above 0 (items per minute).')
    }
    const surface =
      typeof args.surface === 'string' && args.surface !== '' && item !== 'research'
        ? args.surface
        : undefined
    const window = args.window ?? '10m'
    if (window !== '10m' && window !== '1h') throw new UserError("window must be '10m' or '1h'.")
    const raw = (await this.call('bottleneck', { window })) as unknown as RawBottleneckReport & {
      _source: unknown
    }
    const surfaces = asArray(raw.surfaces)
    if (surface && !surfaces.includes(surface)) {
      throw new UserError(`Unknown surface '${surface}'. Surfaces: ${surfaces.join(', ')}`)
    }
    const research =
      item === 'research'
        ? buildResearchReport(
            (await this.call('research', { window })) as unknown as RawResearchReport
          )
        : undefined
    const target = {
      item,
      ...(surface !== undefined && { surface }),
      ...(rate !== undefined && item !== 'research' && { rate }),
    }
    const report = buildBottleneckReport(raw, target, research)
    if (report.chain.length === 1 && report.chain[0]!.verdict === 'not_made') {
      throw new UserError(`No machines make ${item}${surface ? ` on ${surface}` : ''}.`)
    }
    this.remember('bottleneck', { request: args, result: report, at: Date.now() })
    return { ...report, _source: raw._source }
  }

  /** Quality sources, upcycling loops, and uncommon+ stock with upgrades. */
  async quality(args: Record<string, unknown>) {
    const surface =
      typeof args.surface === 'string' && args.surface !== '' ? args.surface : undefined
    const window = args.window ?? '10m'
    if (window !== '10m' && window !== '1h') throw new UserError("window must be '10m' or '1h'.")
    const raw = (await this.call('quality', { window })) as unknown as RawQualityReport & {
      _source: unknown
    }
    if (asArray(raw.rules).length <= 1) throw new UserError("Quality isn't available in this game.")
    const surfaces = asArray(raw.surfaces)
    if (surface && !surfaces.includes(surface)) {
      throw new UserError(`Unknown surface '${surface}'. Surfaces: ${surfaces.join(', ')}`)
    }
    const report = buildQualityReport(raw, surface)
    this.remember('quality', { request: args, result: report, at: Date.now() })
    return { ...report, _source: raw._source }
  }

  /** Enemies, pollution and where to cut it, turret readiness, losses, and attack hot spots per planet. */
  async defense(args: Record<string, unknown>) {
    const surface =
      typeof args.surface === 'string' && args.surface !== '' ? args.surface : undefined
    const raw = (await this.call(
      'defense',
      surface ? { surface } : {}
    )) as unknown as RawDefenseReport & {
      _source: unknown
    }
    if (raw.unknown) {
      throw new UserError(
        `Unknown planet '${surface}'. Planets: ${asArray(raw.names).join(', ')}. Platform turrets are in get_space_platforms.`
      )
    }
    const report = buildDefenseReport(raw)
    if (surface && report.surfaces.length === 0) {
      throw new UserError(`${surface} has no enemies and no pollution.`)
    }
    this.remember('defense', { request: args, result: report, at: Date.now() })
    return { ...report, _source: raw._source }
  }

  async lifetime(args: Record<string, unknown>) {
    const raw = await this.call('lifetime', args)
    const report = buildLifetimeReport(raw as unknown as RawLifetimeReport)
    this.remember('lifetime', { request: args, result: report, at: Date.now() })
    return { ...report, _source: raw._source }
  }

  /** Unlocks from Steam, progress from achievements.dat, and what the loaded save can still earn. All read-only. */
  async achievements(args: Record<string, unknown> = {}) {
    const raw = await this.call('achievements', args)
    const account = readAccount(accountPaths(this.settings))
    const probe = raw as unknown as RawAchievementsReport
    // ticks_played keeps counting while the copy is paused, so rebuild it from the frozen tick.
    const offset = this.backend.ticksPlayedOffset
    const corrected = offset === null ? probe : { ...probe, ticks_played: probe.tick + offset }
    const report = buildAchievementsReport({
      raw: corrected,
      dat: account.dat,
      steam: account.steam,
      sources: account.sources,
      commandsUsed: this.backend.commandsUsedBefore === true,
      text: this.loadAchievementText(),
    })
    this.remember('achievements', { request: args, result: report, at: Date.now() })
    return { ...report, _source: raw._source }
  }

  private loadAchievementText(): AchievementText {
    const exe = this.settings.factorioExe
    if (!exe) return { names: {}, descriptions: {} }
    const dataDir = factorioDataDir(exe)
    this.achievementText ??= loadAchievementText(
      dataDir,
      gameLanguage(dataDir, this.settings.userDataDir)
    )
    return this.achievementText
  }

  /** Samples belt lanes in pairs one tick apart, spread out so inserter bursts average out, and measures flow. */
  async beltFlow(args: Record<string, unknown>) {
    const requested = Math.round(Number(args.samples))
    const samples = Number.isFinite(requested) ? Math.max(1, Math.min(20, requested)) : 6
    const layout = (await this.call('belts', {
      ...args,
      phase: 'layout',
    })) as unknown as RawLayout & { _source?: unknown }
    // Sample the layout's resolved area so a moving player can't shift it.
    const sample = async () =>
      (await this.call('belts', {
        ...args,
        surface: layout.surface,
        position: layout.center,
        radius: layout.radius,
        tag: undefined,
        phase: 'sample',
      })) as unknown as RawSample
    const hasLanes = Array.isArray(layout.lanes) && layout.lanes.length > 0
    const pairs: SamplePair[] = []
    let ticksAdvanced = 0
    if (hasLanes) {
      for (let i = 0; i < samples; i++) {
        const before = await sample()
        ticksAdvanced += (await this.advanceTicks(1)).advanced
        const after = await sample()
        if (after.tick !== before.tick) pairs.push([before, after])
        if (i < samples - 1) ticksAdvanced += (await this.advanceTicks(10)).advanced
      }
    }
    const report = buildBeltReport(layout, pairs, {
      ...(typeof args.item === 'string' ? { item: args.item } : {}),
      ticksAdvanced,
      measured: !hasLanes || pairs.length > 0,
    })
    this.remember('belts', { request: args, result: report, at: Date.now() })
    return { ...report, _source: layout._source }
  }

  /** Save metadata, research, surfaces, power and the biggest production flows, for the dashboard's overview page. */
  async overview(): Promise<Overview> {
    const status = await this.call('status')
    // Built here, not through power() and research(), so the overview doesn't replace the agent's latest queries.
    const power = buildPowerReport(
      (await this.call('power', { surface: '*' })) as unknown as RawPowerReport
    )
    const research = buildResearchReport(
      (await this.call('research', {})) as unknown as RawResearchReport
    )
    const produced = await this.call('production', {
      surface: '*',
      window: '1h',
      sort: 'produced',
      limit: 12,
    })
    const deficits = await this.call('production', {
      surface: '*',
      window: '1h',
      sort: 'deficit',
      limit: 12,
    })
    return {
      source: this.backend.describe(),
      status: status as unknown as GameStatus,
      power: power.networks,
      research,
      top_produced: asArray(produced.rows as ProductionRow[]),
      deficits: asArray(deficits.rows as ProductionRow[]).filter((row) => row.net_per_min < 0),
    }
  }

  async factorySetups(): Promise<Record<string, FactorySetup>> {
    const result = await this.call('machines', { surface: '*', include_drills: false, limit: 5000 })
    const groups = Array.isArray(result.groups) ? (result.groups as MachineGroup[]) : []
    const setups: Record<string, FactorySetup> = {}
    // Groups are sorted by count, so the first group per recipe is the most common build.
    for (const g of groups) {
      if (g.kind !== 'crafting' || !g.recipe || setups[g.recipe]) continue
      setups[g.recipe] = {
        machine: g.machine,
        machine_quality: g.machine_quality,
        crafting_speed: g.crafting_speed ?? 1,
        productivity: g.productivity,
        effects: g.effects,
        modules: Array.isArray(g.modules) ? g.modules : [],
        ...(g.beacon_count ? { beacon_count: g.beacon_count } : {}),
        count: g.count,
        surface: g.surface,
      }
    }
    return setups
  }

  async ratios(req: RatioRequest): Promise<SolveResult & { _source: unknown }> {
    try {
      const calc = await this.calculator()
      const opts: SolveOptions = {
        defaultSetup: req.machine_defaults,
        overrides: req.recipe_setups,
        recipeChoices: req.recipe_choices,
        rawItems: req.raw_items,
        planet: req.planet,
        drill: req.drill,
        factorySetups: req.use_factory_setups ? await this.factorySetups() : {},
      }
      const result = calc.solve(req.targets, opts)
      this.remember('ratios', { request: req, result, at: Date.now() })
      return { ...result, _source: this.backend.describe() }
    } catch (err) {
      if (err instanceof CalcError || err instanceof GameError) throw new UserError(err.message)
      throw err
    }
  }

  async loadSave(name: string | null) {
    try {
      const info = await this.backend.load(name)
      this.invalidate()
      return info
    } catch (err) {
      if (err instanceof GameError) throw new UserError(err.message)
      throw err
    }
  }

  settingsReport(): SettingsReport {
    const { appHome, factorioExe, userDataDir } = this.settings
    return {
      version: APP_VERSION,
      settings: readUserSettings(appHome),
      in_use: { factorio_exe: factorioExe, user_data_dir: userDataDir },
      locked: {
        factorio_exe: Boolean(process.env.FACTORIO_EXE),
        user_data_dir: Boolean(process.env.FACTORIO_USER_DATA_DIR),
      },
      saves: listSaves(savesDir(this.settings))
        .map((save) => save.name)
        .filter((name) => !name.startsWith('_autosave')),
    }
  }

  /** Stores the Settings page's choices and applies them. The save loads in the background. */
  updateSettings(input: unknown): SettingsReport {
    const parsed = userSettingsSchema.safeParse(input)
    if (!parsed.success) throw new UserError('Invalid settings.')
    const { factorio_exe: exe, user_data_dir: dataDir } = parsed.data
    if (exe && !fs.statSync(exe, { throwIfNoEntry: false })?.isFile())
      throw new UserError(`File not found: ${exe}`)
    if (dataDir && !fs.statSync(dataDir, { throwIfNoEntry: false })?.isDirectory())
      throw new UserError(`Folder not found: ${dataDir}`)
    const next = resolveUserSettings(parsed.data)
    try {
      this.backend.assertHomeOutside(next.userDataDir)
    } catch (err) {
      throw new UserError((err as Error).message)
    }

    const moved =
      next.factorioExe !== this.settings.factorioExe ||
      next.userDataDir !== this.settings.userDataDir
    const watchChanged =
      moved ||
      next.watchedSave !== this.settings.watchedSave ||
      next.includeAutosaves !== this.settings.includeAutosaves
    writeUserSettings(this.settings.appHome, parsed.data)
    Object.assign(this.settings, next)
    if (moved) {
      this.invalidate()
      this.achievementText = null
    }
    this.watchSaves()
    // The source includes reload_on_save, which can change without a reload.
    this.emitSource()
    // Failures already show up in the source state.
    if (this.started) void this.backend.applySettings(moved, watchChanged).catch(() => undefined)
    return this.settingsReport()
  }

  saves(limit = 15) {
    return listSaves(savesDir(this.settings))
      .slice(0, limit)
      .map((s) => ({
        name: s.name,
        size_mb: Math.round(s.size / 1e5) / 10,
        modified: new Date(s.mtimeMs).toISOString(),
      }))
  }

  close(): void {
    this.started = false
    this.watcher?.abort.abort()
    this.backend.close()
  }

  async [Symbol.asyncDispose](): Promise<void> {
    this.close()
  }
}
