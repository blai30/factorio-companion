// Types shared between the MCP server, the dashboard API and the web frontend.

export type MachineSetup = {
  machine?: string | undefined
  quality?: string | undefined
  modules?: string[] | undefined
  beacons?: number | undefined
  beacon?: string | undefined
  beacon_modules?: string[] | undefined
}

export type RecipeResultRow = {
  recipe: string
  machine: string
  machines_exact: number
  machines: number
  effective_crafting_speed: number
  productivity_bonus: number
  crafts_per_min: number
  inputs_per_min: Record<string, number>
  outputs_per_min: Record<string, number>
  setup_source: string
  modules?: string[]
  beacons?: string
  effects?: Record<string, number>
  power_mw?: number
  notes?: string[]
  alternative_recipes?: string[]
}

export type MiningRow = {
  item: string
  resource: string
  drill: string
  drills_exact: number
  drills: number
  per_drill_per_min: number
  note: string
}

/** One edge of the production graph: `item` flowing from `from` to `to` at `rate` per minute. */
export type Flow = {
  from: string
  to: string
  item: string
  rate: number
}

export type SolveResult = {
  targets_per_min: Record<string, number>
  recipes: RecipeResultRow[]
  raw_inputs_per_min: Record<string, number>
  byproducts_per_min: Record<string, number>
  mining: MiningRow[]
  total_power_mw: number
  cycles_treated_as_raw: string[] | null
  /** Node ids: "recipe:<name>", "raw:<item>", "target:<item>", "byproduct:<item>". */
  flows: Flow[]
}

export type MachineGroup = {
  kind: 'crafting' | 'mining-drill'
  surface: string
  recipe?: string
  resource?: string
  machine: string
  machine_quality: string
  modules?: { name: string; count: number; quality?: string }[] | Record<string, never>
  effects: Record<string, number>
  beacon_count?: number
  crafting_speed?: number
  productivity: number
  outputs?: { name: string; type: string; per_min_each: number; per_min_total: number }[]
  inputs?: { name: string; type: string; per_min_each: number; per_min_total: number }[]
  output_per_min_total?: Record<string, number>
  count: number
  status: Record<string, number>
  sample_positions: string[]
  working_fraction: number
}

export type CircuitSignal = {
  signal: string
  count: number
}

export type CircuitNetwork = {
  network_id: number
  color: 'red' | 'green'
  connected_entities?: number
  signals: CircuitSignal[] | Record<string, never>
  members: string[]
}

export type CircuitEntity = {
  ref: string
  type: string
  position: { x: number; y: number }
  gps: string
  status?: string
  expression?: string
  recipe?: string
  control?: Record<string, unknown>
  wires: { connector: string; network_id: number; connected_to: string[] }[]
}

export type CircuitReport = {
  tick: number
  network_count: number
  networks: CircuitNetwork[] | Record<string, never>
  entity_count: number
  entities: CircuitEntity[] | Record<string, never>
}

/** One machine on the map, for the status map. */
export type MapMachine = {
  x: number
  y: number
  w: number
  h: number
  name: string
  recipe?: string
  status: string
  ref: string
}

export type MapReport = {
  surface: string
  center: { x: number; y: number }
  radius: number
  machines: MapMachine[] | Record<string, never>
  belts?: { x: number; y: number }[] | Record<string, never>
  roboports?:
    | { x: number; y: number; logistic_radius: number; construction_radius: number }[]
    | Record<string, never>
}

/** Choices from the Settings page. Null uses the default. */
export type UserSettings = {
  factorio_exe: string | null
  user_data_dir: string | null
  /** Save name without .zip. Null watches the newest save. */
  watched_save: string | null
  include_autosaves: boolean
  reload_on_save: boolean
}

export type SettingsReport = {
  version: string
  settings: UserSettings
  in_use: { factorio_exe: string | null; user_data_dir: string }
  /** Set by an environment variable, which wins over the Settings page. */
  locked: { factorio_exe: boolean; user_data_dir: boolean }
  /** Saves to choose from, newest first, without autosaves. */
  saves: string[]
}

/** The paused copy of a save that every query reads from. */
export type SourceInfo = {
  state: 'loading' | 'ready' | 'error'
  app_folder: string
  reload_on_save: boolean
  /** The latest save, when reload_on_save is off and it's newer than the loaded one. */
  newer_save?: { name: string; saved_at: number }
  save?: string
  save_written?: string
  /** When the save was written, in ms since the epoch. */
  saved_at?: number
  save_age_minutes?: number
  pinned?: boolean
  /** How long the last load took. */
  load_ms?: number
  error?: string
}

export type SurfaceSummary = {
  name: string
  planet?: string
  /** Platform display name, may contain rich text like "[item=thruster] Ferry". */
  platform?: string
  space_location?: string
  crafting_machines: number
  mining_drills: number
}

export type GameStatus = {
  factorio_tick: number
  play_time: string
  mods: Record<string, string>
  focus_player?: string
  players:
    | { name: string; connected: boolean; surface: string; position: { x: number; y: number } }[]
    | Record<string, never>
  surfaces: SurfaceSummary[] | Record<string, never>
  research: {
    current?: { name: string; level?: number; progress: number }
    queue: string[] | Record<string, never>
  }
  bonuses: { recipe_productivity?: Record<string, number> } & Record<string, unknown>
}

export type ProductionRow = {
  name: string
  kind: 'item' | 'fluid'
  produced_per_min: number
  consumed_per_min: number
  net_per_min: number
}

export type PowerEntry = { name: string; watts: number; power: string }

export type PowerWarningKind =
  | 'overloaded'
  | 'near_capacity'
  | 'lightning_deficit'
  | 'night_shortfall'
  | 'draining'

export type PowerWarning = { kind: PowerWarningKind; message: string }

export type PowerNetwork = {
  surface: string
  /** Display name of the space platform, which can contain rich text tags. */
  platform?: string | undefined
  network_id: number
  /** 0 on space platforms, which need none. */
  poles: number
  sample_pole?: string | undefined
  consumption: string
  production: string
  capacity: string
  /** Leaves out accumulator charging. */
  consumption_watts: number
  production_watts: number
  /** Peak output of every generator on the network (solar at full daylight, or at the platform's location). */
  capacity_watts: number
  /** Solar share of `capacity_watts`. */
  solar_capacity_watts: number
  /** Missing when nothing draws power. */
  satisfaction?: number
  accumulator_charge?: number
  accumulator_buffer_joules: number
  /** Lightning rods and collectors, with their output averaged over the last hour. */
  lightning?: { attractors: number; average_watts: number }
  /** How long stored energy lasts without lightning or, where night comes, solar, when other generators fall short. */
  runtime_seconds?: number
  /** Consumption over capacity. Null without generators or on lightning networks. */
  load: number | null
  top_producers: PowerEntry[]
  top_consumers: PowerEntry[]
  warnings: PowerWarning[]
}

export type PowerReport = { networks: PowerNetwork[]; note: string }

/** A pack counts as short below this share of what labs need. */
export const PACK_TOLERANCE = 0.95

/** Packs whose coverage is within this factor of the worst pack's are listed with it. */
export const ALSO_SHORT_MARGIN = 1.1

export type ResearchIngredient = { name: string; amount: number }

export type ResearchTech = {
  name: string
  level: number
  /** The tech labs are working on now. */
  current: boolean
  /** 0 to 1, 0 on queued techs. */
  progress: number
  units: number
  units_remaining: number
  unit_seconds: number
  ingredients: ResearchIngredient[]
  /** Progress units per minute. */
  rate_per_min: number
  /** Null when nothing can research it. */
  eta_seconds: number | null
  /** Time until this tech is done, counting everything before it. */
  cumulative_seconds: number | null
}

/** A science pack of the current tech. */
export type ResearchPack = {
  name: string
  per_unit: number
  /** What labs would use at full capacity, divided by freshness for packs that spoil. */
  need_per_min: number
  produced_per_min: number
  consumed_per_min: number
  /** Theoretical output of every machine making the pack. */
  capacity_per_min: number
  /** Its machines are backed up, so supply counts their capacity instead of production. */
  backed_up: boolean
  shortfall_per_min: number
  /** Labs missing science packs that have none of this one. */
  starved_labs: number
  /** Average freshness in the labs (0 to 1). Only set for packs that spoil. */
  freshness?: number
}

export type ResearchLabGroup = {
  name: string
  quality: string
  count: number
  /** Entity status name to count. */
  statuses: Record<string, number>
  speed: number
  productivity: number
}

export type ResearchLimit =
  | { kind: 'idle' | 'no_labs' | 'power' | 'labs'; message: string }
  | {
      kind: 'pack'
      message: string
      pack: string
      /** Other packs of the tech that production covers about as little, worst first. Empty for delivery. */
      also: string[]
      /** Production is below need, or it keeps up but labs still run out (delivery or spoilage). */
      cause: 'production' | 'delivery'
      need_per_min: number
      supply_per_min: number
      starved_labs: number
      labs_total: number
      /** Research per minute once this pack's delivery is fixed, bound by production of every pack. */
      headroom_per_min: number
      /** Freshness of this pack in the labs, when it spoils. */
      freshness?: number
    }

/** The first queued tech that can't be researched, and everything stuck behind it. */
export type ResearchBlock = {
  name: string
  level: number
  /** Techs from this one to the end of the queue. */
  count: number
  /** The pack production covers least of what labs would need. Unset when no lab can research it. */
  pack?: string
}

export type ResearchReport = {
  queue: ResearchTech[]
  limit: ResearchLimit
  /** Research output per minute, counted by the game with lab productivity (effective science per minute). */
  espm: number
  /** Packs used per minute, per pack of a unit, for the least used pack of the current tech. Null when idle. */
  spm: number | null
  /** Progress units per minute on the current tech, estimated from pack consumption. */
  rate_per_min: number
  capacity_per_min: number
  labs_working: number
  labs_total: number
  /** Time to finish the techs before the first blocked one. Null when that is none. */
  queue_seconds: number | null
  blocked: ResearchBlock | null
  packs: ResearchPack[]
  labs: ResearchLabGroup[]
  window: string
  note: string
}

/**
 * What a bottleneck step found. Roots end the chain: no_power, depleted, under_built, byproduct, backed_up, ok, idle,
 * delivery, stale, raw, not_made, labs, cut_off. Starved, imported, and research pass the blame on.
 */
export type BottleneckVerdict =
  | 'research'
  | 'no_power'
  | 'depleted'
  | 'starved'
  | 'under_built'
  | 'backed_up'
  | 'byproduct'
  | 'ok'
  | 'idle'
  | 'imported'
  | 'delivery'
  | 'stale'
  | 'spoiling'
  | 'raw'
  | 'not_made'
  | 'labs'
  | 'elsewhere'
  | 'cut_off'

/** One item on one surface in the chain, or the labs (`item` 'research', no surface). */
export type BottleneckStep = {
  item: string
  surface: string | null
  verdict: BottleneckVerdict
  message: string
  /** What to do about it. Set on roots. */
  fix?: string
  /** Per minute. Null when the question is only why machines run below capacity. */
  need_per_min: number | null
  produced_per_min: number
  consumed_per_min: number
  /** Theoretical output of the machines making it here. Lab capacity for the research step. */
  capacity_per_min: number
  machines: number
  /** Entity status name to count, over every machine making it here. */
  statuses: Record<string, number>
  /** Average freshness at the consumers (0 to 1), for items that spoil. */
  freshness?: number
  positions: string[]
}

/** A problem found off the main chain. */
export type BottleneckFinding = {
  item: string
  surface: string | null
  verdict: BottleneckVerdict
  message: string
  fix?: string
  positions: string[]
}

/** `item` is 'research' or an item or fluid name. `surface` and `rate` only apply to items. */
export type BottleneckTarget = { item: string; surface?: string; rate?: number }

export type BottleneckReport = {
  target: BottleneckTarget
  /** From the target down to the root cause, which is last. */
  chain: BottleneckStep[]
  also: BottleneckFinding[]
  window: string
  note: string
}

/** One quality and how items move up from it (2.1 rules, read from the game). */
export type QualityRule = {
  name: string
  level: number
  next?: string
  /** The chance to go up from this quality is the quality effect times this. */
  next_probability: number
  /** After going up to this quality, the chance to go up once more. */
  chain_probability: number
  unlocked: boolean
}

export type QualityShare = { quality: string; share: number }

/** Machines with a quality chance that aren't part of an upcycling loop. */
export type QualitySource = {
  surface: string
  recipe: string
  /** The quality the machines work on (the recipe quality). */
  tier: string
  machines: number
  /** Machine counts with quality, eg. "7x electromagnetic-plant@uncommon". */
  machine_text: string
  modules_text: string
  chance: number
  distribution: QualityShare[]
  /** Items above the input tier per minute at full speed. */
  expected_per_min: number
  /** Measured output above the input tier, per quality. Surface-wide for the recipe's products. */
  measured: { quality: string; per_min: number; lifetime: number }[]
  positions: string[]
}

export type QualityLoopStall = {
  kind: 'missing' | 'backed_up' | 'no_power' | 'starved'
  message: string
}

export type QualityLoopTier = {
  quality: string
  crafters: number
  /** Crafter statuses only. Recyclers take any quality, so they are reported on the loop. */
  statuses: Record<string, number>
  /** Crafter chance and productivity the yield uses for this tier (from the nearest tier below with crafters). */
  craft_chance: number
  productivity: number
  /** The loop item and its ingredients at this quality, surface-wide. */
  items: { name: string; produced_per_min: number; consumed_per_min: number }[]
  stall?: QualityLoopStall
}

export type QualityLoop = {
  surface: string
  item: string
  kind: 'craft_recycle' | 'self_recycle'
  /** Best unlocked quality. */
  top: string
  tiers: QualityLoopTier[]
  /** Every recycler of the loop, whatever quality it processed at save time. Chance is count-weighted and the same on every tier. */
  recyclers: { count: number; statuses: Record<string, number>; chance: number }
  /** The recycler bank is backed up or out of power. Starved recyclers aren't a stall. */
  recycler_stall?: QualityLoopStall
  /** Expected top-quality items per normal item worth of input, or null when every pass returns as much as it takes. */
  yield: number | null
  /** Measured top-quality output of the item and its ingredients. */
  top_per_min: { name: string; per_min: number }[]
  positions: string[]
}

export type QualityStockRow = {
  name: string
  quality: string
  held: number
  placed: number
  held_on: Record<string, number>
}

export type QualityUpgradeTarget = {
  surface: string
  recipe: string
  /** The group's recipe quality. */
  tier: string
  state: ProducerState
  utilization: number
  /** The quality being replaced. */
  from: string
  replace: number
  gain: string
  positions: string[]
}

export type QualityUpgrade = {
  kind: 'machine' | 'module'
  name: string
  quality: string
  held: number
  targets: QualityUpgradeTarget[]
}

export type QualityWasted = {
  surface: string
  machine: string
  recipe: string
  count: number
  positions: string[]
}

export type QualityStock = {
  rows: QualityStockRow[]
  upgrades: QualityUpgrade[]
  wasted: QualityWasted[]
}

export type QualityReport = {
  rules: QualityRule[]
  /** Best unlocked quality. */
  top: string
  sources: QualitySource[]
  loops: QualityLoop[]
  stock: QualityStock
  window: string
  note: string
}

/** Counts or rates over the last hour, 10 hours, and 50 hours. */
export type Windowed = { one_hour: number; ten_hours: number; fifty_hours: number }

export type EnemyCounts = { spawners: number; worms: number; units: number; demolishers: number }

export type PollutionEmitter = { name: string; per_min: number; share: number }

export type DefensePollution = {
  /** `pollution` or `spores`. */
  pollutant: string
  /** Per minute, averaged over each window. */
  emitted: Windowed
  absorbed: Windowed
  /** Emitted is more than 5% above absorbed over 10 hours. */
  growing: boolean
  /** By entity name, last hour, per minute. */
  top_emitters: PollutionEmitter[]
  /** Last hour, per minute. */
  absorbers: { tiles: number; trees: number; spawners: number; other: number }
  spawners: number
  spawners_in_cloud: number
  chunks: number
  max_chunk: number
}

/** A ranked way to cut a machine group's emissions. */
export type ReductionAdvice = {
  kind: 'efficiency' | 'machine_tier'
  entity: string
  quality: string
  recipe: string | null
  machines: number
  /** Estimated emissions of the group per minute (last hour). */
  emissions_per_min: number
  saving_per_min: number
  message: string
  positions: string[]
}

/** Emissions a group's speed and productivity effects add. A trade-off, so not ranked with the advice. */
export type ModulePollution = {
  entity: string
  quality: string
  recipe: string | null
  machines: number
  modules_text: string
  emissions_per_min: number
  added_per_min: number
  positions: string[]
}

export type TurretState = 'ok' | 'empty' | 'weak_ammo' | 'no_power' | 'no_fluid' | 'other'

export type TurretSummary = {
  name: string
  count: number
  states: Partial<Record<TurretState, number>>
  ammo: { name: string; quality: string; count: number }[]
}

/** Turrets or spidertrons of one name with the same loaded ammo, against the best researched ammo. */
export type AmmoCheck = {
  /** Turret or spidertron name. */
  holder: string
  count: number
  loaded: string
  /** Researched ammo that kills the planet's enemies at least 1.25x faster, or null. */
  best: string | null
  /** How many times faster `best` kills them (1 without a better ammo). */
  gain: number
  /** Area ammo at least half as fast per target, eg. "explosive-rocket (radius 6.5)". */
  area: string[]
  positions: string[]
}

export type SpidertronRow = {
  gps: string
  name: string
  ammo: { name: string; quality: string; count: number }[]
  /** Fires without a driver. */
  auto_target: boolean
  /** Active defense equipment (eg. personal laser defense). */
  equipment: { name: string; count: number }[]
}

export type ArtilleryReport = {
  turrets: number
  wagons: number
  empty: number
  shells: { name: string; quality: string; count: number }[]
  /** Tiles, with range research. */
  range: number
  spawners: number
  /** Spawners within range of at least one artillery turret or wagon. */
  spawners_in_range: number
}

export type LandMines = {
  placed: number
  /** Land mines destroyed by enemies, counted per window. */
  lost: Windowed
  /** Land mine ghosts waiting to be built (planned or destroyed). */
  ghosts: number
}

export type DefenseWarning = {
  kind:
    | 'empty'
    | 'no_power'
    | 'no_fluid'
    | 'weak_ammo'
    | 'resisted'
    | 'spider_no_ammo'
    | 'spider_manual'
  count: number
  message: string
  positions: string[]
}

/** Buildings destroyed by enemies, counted per window. */
export type LossRow = { name: string } & Windowed

export type EvidenceKind = 'remnant' | 'ghost' | 'damaged'

/** A cluster of attack evidence and turret problems. */
export type HotSpot = {
  gps: string
  x: number
  y: number
  /** Tiles from the center to the farthest point (at least 16). */
  radius: number
  remnants: number
  damaged: number
  /** Ghosts waiting to be built (planned or destroyed). Only counted next to remnants or damage. */
  ghosts: number
  empty_turrets: number
  unpowered_turrets: number
  /** Tiles to the nearest spawner, or null without spawners. */
  nearest_spawner: number | null
}

export type DefenseMap = {
  center: { x: number; y: number }
  radius: number
  /** Top-left tile of each polluted chunk (32x32 tiles). */
  chunks: { x: number; y: number; value: number }[]
  turrets: { x: number; y: number; name: string; state: TurretState }[]
  evidence: { x: number; y: number; kind: EvidenceKind; name: string }[]
  spawners: { x: number; y: number; in_cloud: boolean }[]
}

export type DefenseSurface = {
  surface: string
  evolution: number
  enemies: EnemyCounts
  /** Null on surfaces without a pollutant (eg. Vulcanus). */
  pollution: DefensePollution | null
  advice: ReductionAdvice[]
  module_pollution: ModulePollution[]
  turrets: TurretSummary[]
  ammo: AmmoCheck[]
  spidertrons: SpidertronRow[]
  /** Null without artillery. */
  artillery: ArtilleryReport | null
  /** Null when none are placed or lost. */
  land_mines: LandMines | null
  warnings: DefenseWarning[]
  losses: LossRow[]
  /** Enemies killed (units, spawners, worms, demolishers), counted per window. */
  kills: Windowed
  hot_spots: HotSpot[]
  /** Null when there's nothing to draw. */
  map: DefenseMap | null
}

export type DefenseReport = {
  surfaces: DefenseSurface[]
  pollution_enabled: boolean
  expansion_enabled: boolean
  note: string
}

/** A read-only file the achievements report comes from. `modified` is epoch ms. */
export type AchievementSource = { path: string | null; modified: number | null; error?: string }

export const ACHIEVEMENT_STATUSES = [
  'unlocked',
  'ineligible',
  'unverifiable',
  'in_progress',
  'eligible',
] as const
export type AchievementStatus = (typeof ACHIEVEMENT_STATUSES)[number]

/** Counter progress, or play time against a time limit (`ticks`). */
export type AchievementProgress = { current: number; target: number; unit: 'count' | 'ticks' }

export type Achievement = {
  name: string
  title: string
  description: string
  type: string
  status: AchievementStatus
  /** Epoch ms, from Steam. */
  unlocked_at?: number
  progress?: AchievementProgress
  /** Why the achievement is ineligible or unverifiable. */
  reason?: string
  note?: string
}

export type AchievementsReport = {
  achievements: Achievement[]
  unlocked: number
  total: number
  ticks_played: number
  commands_used: boolean
  finished: boolean
  sources: { dat: AchievementSource; steam: AchievementSource }
}

/** Why robots haven't filled a request yet. */
export type ShortfallCause =
  | 'not_in_network'
  | 'insufficient_stock'
  | 'robots_busy'
  | 'charging_congestion'
  | 'in_progress'

type RobotCounts = { total: number; available: number }

export type LogisticNetwork = {
  network_id: number
  surface: string
  sample_position: string
  /** Non-mobile cells only. */
  roboports: number
  /** True when every cell is a personal roboport (character or vehicle). */
  mobile: boolean
  logistic_robots: RobotCounts
  construction_robots: RobotCounts
  charging: {
    charging: number
    waiting: number
    busiest_roboports: { position: string; waiting: number }[] | Record<string, never>
  }
  storage: {
    slots: number
    free_slots: number
    top_items: { name: string; quality?: string; count: number }[] | Record<string, never>
  }
  unfulfilled_count: number
}

/** One item + quality that requesters in a network are short on, summed across requesters. */
export type Shortfall = {
  name: string
  quality: string
  missing: number
  requesters: number
  requester_positions: string[] | Record<string, never>
  /** Count robots can pick up (storage, providers, buffers). */
  available_stock: number
}

export type UnfulfilledRequest = Shortfall & {
  network_id: number
  surface: string
  cause: ShortfallCause
}

export type LogisticsReport = {
  networks: LogisticNetwork[]
  /** Sorted by missing count. Every shortfall for one network, the top few across several. */
  unfulfilled: UnfulfilledRequest[]
  note?: string
}

export type ItemCount = { name: string; quality?: string; count: number }

/** One wait condition of a schedule stop, flattened by the probe. */
export type WaitCondition = {
  type: string
  compare_type?: 'and' | 'or'
  ticks?: number
  signal?: string
  comparator?: string
  constant?: number
  second_signal?: string
}

/** A schedule stop with its wait conditions as one line of text. */
export type ScheduleStop = { station: string; current: boolean; temporary: boolean; wait: string }

/** A hub request the planet hasn't delivered yet. */
export type HubRequest = { name: string; quality: string; missing: number; incoming: number }

export type PlatformFlow = {
  name: string
  kind: 'item' | 'fluid'
  produced_per_min: number
  consumed_per_min: number
}

export type PlatformProblemKind =
  | 'no_path'
  | 'no_schedule'
  | 'waiting_on_delivery'
  | 'thrusters_no_fuel'
  | 'turrets_no_ammo'
  | 'hub_full'

export type PlatformProblem = { kind: PlatformProblemKind; message: string }

export type PlatformDetail = {
  stops: ScheduleStop[]
  interrupts: string[]
  hub_requests: HubRequest[]
  thrusters: { total: number; statuses: Record<string, number>; fuel: number; oxidizer: number }
  flows: PlatformFlow[]
  turrets: {
    total: number
    ammo_turrets: number
    by_name: Record<string, number>
    ammo: ItemCount[]
    empty: number
    empty_positions: string[]
  }
  hub_inventory: { slots: number; free_slots: number; top_items: ItemCount[] }
}

export type SpacePlatform = {
  /** Display name, may contain rich text like "[item=thruster] Ferry". */
  name: string
  surface: string
  hub_position?: string
  /** A `defines.space_platform_state` name, eg. "on_the_path". */
  state: string
  /** Where the platform is stopped. */
  location?: string
  /** Where the platform is traveling, with progress from 0 to 1. */
  route?: { from: string; to: string; progress: number }
  speed_kms: number
  weight: number
  waiting_on_delivery: boolean
  completed_trips: number
  problems: PlatformProblem[]
  /** Only when a single platform was asked for. */
  detail?: PlatformDetail
  note?: string
}

export type PlatformsReport = { platforms: SpacePlatform[]; note?: string }

export type TrainSummary = {
  id: number
  /** A `defines.train_state` name, eg. "wait_signal". */
  state: string
  surface: string
  /** Front stock position. */
  position: string
  speed_kmh: number
  /** The stop it's at. */
  station?: string
  /** Where its path ends. */
  destination?: string
  /** The signal it's waiting at. */
  signal?: string
}

export type TrainDetail = TrainSummary & {
  group?: string
  locomotives: number
  cargo_wagons: number
  fluid_wagons: number
  weight: number
  stops: ScheduleStop[]
  interrupts: string[]
  cargo: ItemCount[]
  path?: { traveled: number; total: number }
}

export type TrainStop = {
  name: string
  surface: string
  position: string
  /** null means no limit. */
  limit: number | null
  count: number
  priority: number
  status: string
}

/** Stops sharing a name on one surface. */
export type Station = {
  name: string
  surface: string
  stops: number
  /** Sum of the stops' limits, null when any stop has no limit. */
  limit: number | null
  /** Trains heading to or at these stops (counts against the limit). */
  assigned: number
  /** Trains whose path ends here. */
  heading: number
  /** Trains heading here and waiting at a signal or blocked by a full destination. */
  queued: number
  full: boolean
}

export type TrainProblemKind = 'no_path' | 'destination_full' | 'no_schedule' | 'station_full'

export type TrainProblem = {
  kind: TrainProblemKind
  message: string
  train?: number
  station?: string
}

export type TrainsReport = {
  state_counts: Record<string, number>
  /** Flagged trains plus trains waiting at a signal or in manual control. */
  problem_trains: TrainSummary[]
  stations: Station[]
  problems: TrainProblem[]
  station_detail?: { name: string; stops: TrainStop[]; heading: TrainSummary[]; serving: number[] }
  train_detail?: TrainDetail
  note?: string
}

/** Quality is left out when it's normal, or when the game doesn't record it. */
export type LifetimeName = { name: string; quality?: string }

export type LifetimeCount = LifetimeName & { count: number }

export type LifetimeFlow = LifetimeName & {
  kind: 'item' | 'fluid'
  produced: number
  /** Everything consumed: crafting ingredients, fired ammo, fuel, research, etc. */
  used: number
}

export type LifetimeTurret = LifetimeName & { kills: number; damage: number; gps: string }

export type LifetimePollution = {
  surface: string
  pollutant: string
  emitted: number
  absorbed: number
}

/** Totals since the save started. */
export type LifetimeReport = {
  ticks_played: number
  totals: {
    items_produced: number
    items_recycled: number
    enemies_killed: number
    asteroids_destroyed: number
    player_deaths: number
    built: number
    mined: number
    lost: number
  }
  /** Counted for the whole save, even when the report covers one surface. */
  rockets: { launched: number; cargo: LifetimeCount[] }
  flows: LifetimeFlow[]
  /** From standing recyclers only. Removed ones aren't counted. */
  recycled: {
    /** By what each recycler is set to now. */
    rows: { name: string; machines: number; count: number }[]
    /** Items the same recyclers took before. The game doesn't record which. */
    earlier: number
  }
  kills: Record<'enemies' | 'asteroids' | 'nature' | 'other', LifetimeCount[]>
  weapons: {
    /** Only weapons still standing. Damage is null for trains. */
    rows: (LifetimeName & { placed: number; kills: number; damage: number | null })[]
    /** The game doesn't record what mines kill. Null without any mines. */
    land_mines: { placed: number; exploded: number; destroyed: number } | null
    /** Enemy and asteroid kills no standing turret or train accounts for. */
    unattributed: number
    top_turrets: LifetimeTurret[]
  }
  lost: LifetimeCount[]
  building: (LifetimeName & { built: number; mined: number })[]
  /** Nukes, grenades, fish, eggs, etc. Listed even at zero. */
  notable: LifetimeFlow[]
  pollution: LifetimePollution[]
}

export type LaneState = 'empty' | 'backed_up' | 'at_capacity' | 'sparse' | 'flowing'

export type BeltLane = {
  /** Stacks per tile against the max of 4, from 0 to 1. */
  fill: number
  items_per_s: number
  capacity: number
  state: LaneState
}

/** Connected belts in one direction, split at splitters, merges, and side-loads. */
export type BeltRun = {
  id: number
  tier: string
  length: number
  start: string
  end: string
  /** Entity centers in travel order, for drawing. */
  points: { x: number; y: number }[]
  /** Top 3 items by count. */
  items: ItemCount[]
  left: BeltLane
  right: BeltLane
  /** The more severe of the two lane states. */
  state: LaneState
  imbalance: boolean
  /** Direction of the run's first belt (north 0, east 4, south 8, west 12). */
  direction: number
}

/** One belt (two lanes) entering or leaving a splitter. */
export type SplitterBelt = { items_per_s: number; fill: number }

export type BeltSplitter = {
  id: number
  position: string
  x: number
  y: number
  tier: string
  inputs: SplitterBelt[]
  outputs: SplitterBelt[]
}

export type BeltAdviceKind =
  | 'throughput_limited'
  | 'not_balancing'
  | 'uneven_parallel_belts'
  | 'single_lane'
  | 'unnecessary'

export type BeltAdvice = {
  kind: BeltAdviceKind
  message: string
  position: string
  x: number
  y: number
  /** Ids of the runs involved. */
  runs: number[]
  /** Ids of the splitters involved. */
  splitters: number[]
}

export type BeltReport = {
  surface: string
  center: { x: number; y: number }
  radius: number
  stack_size: number
  samples: number
  /** Ticks the snapshot was advanced while sampling (0 in live mode). */
  ticks_advanced: number
  /** Average per sample pair of items that left the area or couldn't be followed between samples. */
  untracked: number
  state_counts: Partial<Record<LaneState, number>>
  runs: BeltRun[]
  splitters: BeltSplitter[]
  advice: BeltAdvice[]
  note?: string
}

/** Time windows of the in-game statistics graphs. */
export const HISTORY_WINDOWS = ['5s', '1m', '10m', '1h', '10h', '50h', '250h', '1000h'] as const
export type HistoryWindow = (typeof HISTORY_WINDOWS)[number]

/** Series are oldest-first, one value per `sample_seconds`. */
type HistoryBase = { window: HistoryWindow; sample_seconds: number; points: number }

export type ItemSeries = {
  name: string
  kind: 'item' | 'fluid'
  produced: number[]
  consumed: number[]
}
export type ItemHistory = HistoryBase & { series: ItemSeries[] | Record<string, never> }

export type PowerSeries = {
  name: string
  average_watts: number
  watts: number[]
  includes?: string[]
}
export type PowerHistory = HistoryBase & {
  surface: string
  /** Missing on space platforms, where one network powers the whole surface. */
  network_id?: number
  producers: PowerSeries[] | Record<string, never>
  consumers: PowerSeries[] | Record<string, never>
}

export type Overview = {
  source: SourceInfo
  status: GameStatus
  power: PowerNetwork[]
  research: ResearchReport
  top_produced: ProductionRow[]
  deficits: ProductionRow[]
}

/** Lua's table_to_json encodes empty tables as {}. */
export type LuaList<T> = T[] | Record<string, never>

/** Lua's table_to_json encodes empty tables as {}: normalize to arrays. */
export function asArray<T>(value: LuaList<T> | undefined | null): T[] {
  return Array.isArray(value) ? value : []
}

/** "empty", "<1 min", "~12 min", "~2.0 h". */
export function formatDuration(seconds: number): string {
  if (seconds <= 0) return 'empty'
  if (seconds < 60) return '<1 min'
  if (seconds < 3600) return `~${Math.round(seconds / 60)} min`
  return `~${(seconds / 3600).toFixed(1)} h`
}

/** Play time from ticks: "38h 50m", "40h", "12m". */
export function formatPlayTime(ticks: number): string {
  if (ticks > 0 && ticks < 3600) return '<1m'
  const minutes = Math.floor(ticks / 3600)
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest}m`
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`
}

/** Buckets Factorio entity statuses into the colors used by the dashboard. */
export function statusCategory(
  status: string
): 'working' | 'starved' | 'blocked' | 'power' | 'idle' {
  if (status === 'working' || status === 'normal') return 'working'
  if (
    [
      'item_ingredient_shortage',
      'fluid_ingredient_shortage',
      'no_ingredients',
      'no_input_fluid',
      'no_minable_resources',
      'missing_required_fluid',
      'waiting_for_source_items',
      'missing_science_packs',
    ].includes(status)
  )
    return 'starved'
  if (
    [
      'full_output',
      'not_enough_space_in_output',
      'waiting_for_space_in_destination',
      'full_burnt_result_output',
      'waiting_to_launch_rocket',
    ].includes(status)
  )
    return 'blocked'
  if (['no_power', 'low_power', 'not_plugged_in_electric_network', 'no_fuel'].includes(status))
    return 'power'
  return 'idle'
}

/** Producers at or above this share of their capacity keep up. */
export const BUSY_SHARE = 0.9

/** Why producers run below capacity, or `busy` when they keep up. */
export type ProducerState = 'busy' | 'power' | 'starved' | 'backed_up' | 'depleted' | 'idle'

/**
 * Classifies producers by utilization first, then by their heaviest blocking status. A backed-up line flickers
 * between working and full_output, so status shares alone can't tell. Ties go to power, depleted, starved, backed_up.
 * `statuses` holds weights (machine counts, or capacity per status). The top blocker only counts when its share of the
 * total weight reaches half the unused share of capacity, else the producers are idle: working, but below speed.
 */
export function classifyProducers(
  produced: number,
  capacity: number,
  statuses: Record<string, number>
): ProducerState {
  if (capacity > 0 && produced >= capacity * BUSY_SHARE) return 'busy'
  const counts = { power: 0, depleted: 0, starved: 0, backed_up: 0 }
  for (const [status, count] of Object.entries(statuses)) {
    const category = statusCategory(status)
    if (status === 'no_minable_resources') counts.depleted += count
    else if (category === 'power') counts.power += count
    else if (category === 'starved') counts.starved += count
    else if (category === 'blocked') counts.backed_up += count
  }
  const order = ['power', 'depleted', 'starved', 'backed_up'] as const
  const top = order.reduce((best, state) => (counts[state] > counts[best] ? state : best))
  const total = Object.values(statuses).reduce((sum, weight) => sum + weight, 0)
  const unused = capacity > 0 ? 1 - produced / capacity : 1
  return counts[top] > 0 && counts[top] / total >= unused / 2 ? top : 'idle'
}
