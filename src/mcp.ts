// MCP server exposing read-only Factorio analysis tools to AI agents (Claude, Copilot, etc.).
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import { filterAchievements } from './achievements.ts'
import { APP_VERSION } from './config.ts'
import { trimLifetimeReport } from './lifetime.ts'
import { type GameService, UserError } from './service.ts'
import { ACHIEVEMENT_STATUSES, HISTORY_WINDOWS } from './shared/types.ts'

const INSTRUCTIONS = `Tools for helping a player with their current Factorio 2.x / Space Age game. No mods are used.

How the data is obtained (tell the user when relevant): the newest save file (or the one chosen on the
dashboard's Settings page, with its autosaves) is copied and loaded in a private,
hidden headless Factorio server, paused at the moment it was saved. The user's saves are never modified. Data is
only as fresh as the loaded save. Check save_age_minutes and reload_on_save under _source in get_game_status:
- reload_on_save true: every save (Ctrl+S or autosave) reloads the copy automatically.
- reload_on_save false: the copy stays the same while the user keeps saving, and newer_save appears when there is a
  later save. When starting a new task, call load_save without a name if newer_save is present. Don't do it partway
  through a task unless the user asks: it discards changes made to the copy, and earlier results no longer match.

Typical workflow:
1. get_game_status - what save, which surfaces/planets, research, productivity bonuses, player position.
2. Use map tags (list_map_tags) or the player's position to locate the area the user is asking about.
3. Production: get_production_stats (actual rates) + find_machines (installed machines, modules, theoretical
   rates, statuses like item_ingredient_shortage / full_output) to find bottlenecks.
4. Ratios: calculate_ratios uses the game's real recipe/module/beacon/quality data and the player's research.
5. Circuits: inspect_circuit_network shows combinator logic as readable expressions and live signal values;
   advance_ticks steps the paused copy forward so you can watch signals change.
6. Logistics: when machines show item_ingredient_shortage inside bot coverage, get_logistics lists robot requests
   that aren't being filled and why (item not in network, not enough stock, robots busy, charging congestion).
7. Space Age: get_space_platforms explains where each platform is and why one is stuck or slow (no path, waiting
   on a rocket delivery, thrusters out of fuel, turrets without ammo, full hub).
8. Trains: get_trains lists stuck trains (no path, destination full, no schedule), trains waiting at signals, and per
   station the train limit vs trains assigned, heading there, and queued. Pass station or train for detail.
9. Belts: get_belt_flow measures belts in an area: each lane's fill and actual items/s against capacity, and whether
   it's backed up (the problem is downstream), at capacity (the belt is the limit), flowing, sparse, or imbalanced.
   It also gives balancer advice: where a balancer is needed and where one does nothing.
10. Achievements: get_achievements shows what's unlocked, progress, and what the loaded save can still earn, with
   the reason when it can't (eg. the game was already cleared, a time limit passed, achievements are disabled by console commands or the map editor).
11. Bottlenecks: find_bottleneck answers "why is my research slow?" or "why are my rocket parts slow?" with a chain
   from the target down to the root cause (starved, backed up, no power, under-built with machines to add, shipping
   between surfaces, stale science packs). Use it first for any "why is X slow" question, then the tools above for detail.
12. Quality: get_quality covers quality modules and their odds per tier, upcycling loops (yield and where a loop
   stalls), and uncommon+ items lying around that could replace normal machines and modules.
13. Defense and pollution: get_defense covers attacks and what drives them: evolution, pollution or spores reaching
   spawners, where to cut emissions, turrets, spidertrons, artillery, and land mines (empty, unpowered, weak ammo by
   real damage against the local enemies, resisted damage types), losses, and attack hot spots.
14. Lifetime totals: get_lifetime_stats answers "how many X have I made/used/killed/built/lost in this save". Use
   get_production_stats for current rates.

Visual dashboard: results of calculate_ratios, find_bottleneck, get_quality, get_defense, get_lifetime_stats, find_machines, inspect_circuit_network, get_logistics, get_space_platforms, get_trains, get_belt_flow and show_area_map are
also drawn in a local web dashboard (production flow diagram, machine status heatmap, circuit graph). Call
open_dashboard to get its URL and share it with the user when a picture would help.
Positions are shown as [gps=x,y,surface] strings which the user can paste into Factorio chat to ping the spot.
Item/recipe names are internal names (e.g. 'electronic-circuit', 'assembling-machine-3').`

const surface = z
  .string()
  .optional()
  .describe(
    "Surface/planet name (e.g. 'nauvis', 'vulcanus', 'platform-1' or a platform's display name). Default: the player's current surface."
  )
const position = z
  .object({ x: z.number(), y: z.number() })
  .optional()
  .describe("Center position {x, y}. Default: the player's position.")
const tag = z
  .string()
  .optional()
  .describe('Text of a map tag (chart tag) to center on, case-insensitive substring match.')
const player = z
  .string()
  .optional()
  .describe(
    'Player name to use as the reference (default: the connected or most recently online player).'
  )
const machineSetup = z.object({
  machine: z
    .string()
    .optional()
    .describe(
      "Machine prototype, e.g. 'assembling-machine-3', 'foundry'. Default: fastest unlocked machine that can craft the recipe."
    ),
  quality: z.string().optional().describe("Machine quality, e.g. 'normal', 'rare', 'legendary'."),
  modules: z
    .array(z.string())
    .optional()
    .describe(
      "Modules in each machine, e.g. 'productivity-module-3@legendary' or '2x speed-module-2'. An entry without a count fills the remaining slots."
    ),
  beacons: z.number().int().optional().describe('Number of beacons affecting each machine.'),
  beacon: z
    .string()
    .optional()
    .describe("Beacon prototype and quality, e.g. 'beacon' or 'beacon@rare'."),
  beacon_modules: z
    .array(z.string())
    .optional()
    .describe('Modules in each beacon, same format as modules.'),
})

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean }

function json(value: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
}

// Expected failures (bad names, missing saves, Lua errors) go back to the agent as readable tool errors.
async function wrap(fn: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return json(await fn())
  } catch (err) {
    if (err instanceof UserError)
      return { content: [{ type: 'text', text: err.message }], isError: true }
    throw err
  }
}

export function buildMcpServer(service: GameService, dashboardUrl: string): McpServer {
  const server = new McpServer(
    { name: 'factorio', version: APP_VERSION },
    { instructions: INSTRUCTIONS }
  )
  const backend = service.backend

  server.registerTool(
    'get_game_status',
    {
      description: `Overview of the game: which save is loaded and how old it is, surfaces/planets/platforms with machine counts,
players and positions, current research and queue, and research bonuses (mining productivity, per-recipe productivity,
inserter/belt stack sizes). Call this first.`,
      inputSchema: { player },
    },
    (args) => wrap(() => service.call('status', args))
  )

  server.registerTool(
    'list_saves_available',
    {
      description: 'List save files (newest first). `current` is the loaded one.',
      inputSchema: { limit: z.number().int().default(15) },
    },
    ({ limit }) => wrap(async () => ({ saves: service.saves(limit), current: backend.describe() }))
  )

  server.registerTool(
    'load_save',
    {
      description: `(Re)load a save, or pin a specific save to analyze until the app restarts. The original file is only copied, never modified.`,
      inputSchema: {
        save_name: z
          .string()
          .optional()
          .describe(
            'Save name without .zip. Omit to load the latest version of the save the app watches.'
          ),
      },
    },
    ({ save_name }) => wrap(() => service.loadSave(save_name ?? null))
  )

  server.registerTool(
    'get_production_stats',
    {
      description: `Actual production and consumption rates per minute (same data as the in-game production statistics window),
with net surplus/deficit. Use sort='deficit' to find items being consumed faster than produced.`,
      inputSchema: {
        items: z
          .array(z.string())
          .optional()
          .describe('Only these items/fluids (internal names). Default: all.'),
        window: z.enum(['5s', '1m', '10m', '1h', '10h', '50h', '250h', '1000h']).default('10m'),
        surface: z
          .string()
          .default('*')
          .describe("Surface name, or '*' for all surfaces combined (default)."),
        sort: z.enum(['produced', 'consumed', 'deficit', 'surplus']).default('produced'),
        limit: z.number().int().default(40),
      },
    },
    (args) => wrap(() => service.call('production', args))
  )

  server.registerTool(
    'find_machines',
    {
      description: `Find crafting machines (assemblers, furnaces, foundries, chem plants, EM plants, ...) and mining drills,
grouped by identical setup (recipe, machine, quality, modules, beacon effects). For each group: count, effective
crafting speed and productivity (modules + beacons + quality + research), theoretical input/output rates per machine
and in total, status breakdown (working, item_ingredient_shortage, full_output, no_power, ...) and sample [gps]
locations. Great for bottleneck hunting and checking existing builds. Also shown in the dashboard.`,
      inputSchema: {
        item: z
          .string()
          .optional()
          .describe(
            'Only machines whose recipe produces or consumes this item, or drills mining it.'
          ),
        recipe: z.string().optional().describe('Only machines set to this recipe.'),
        surface: z
          .string()
          .optional()
          .describe("Surface name, '*' for all. Default: player's surface."),
        position,
        radius: z.number().optional().describe('Search radius in tiles around the position/tag.'),
        tag,
        include_drills: z.boolean().default(true),
        limit: z.number().int().default(40),
        player,
      },
    },
    (args) => wrap(() => service.findMachines(args))
  )

  server.registerTool(
    'inspect_entities',
    {
      description: `Detailed state of individual entities near a spot: recipe, status, modules, beacons, crafting progress,
inventories, fluids, inserter pickup/drop targets and filters, train stops, wires and control behavior (circuit
conditions, read/set modes), and live circuit signals. Results are sorted by distance.`,
      inputSchema: {
        refs: z
          .array(z.string())
          .optional()
          .describe(
            "Specific entities, as printed by other tools: 'decider-combinator#12345' or '[gps=x,y,surface]'."
          ),
        selected: z
          .boolean()
          .default(false)
          .describe('Inspect what the player was hovering over when the game was saved.'),
        name: z.string().optional().describe("Entity prototype name filter, e.g. 'inserter'."),
        type: z
          .string()
          .optional()
          .describe("Entity type filter, e.g. 'assembling-machine', 'inserter', 'train-stop'."),
        surface,
        position,
        radius: z.number().optional().describe('Search radius (default 10).'),
        tag,
        include_signals: z.boolean().default(true),
        limit: z.number().int().default(25),
        player,
      },
    },
    ({ selected, ...args }) =>
      wrap(() => service.call('inspect', { ...args, selected: selected || undefined }))
  )

  server.registerTool(
    'inspect_circuit_network',
    {
      description: `Map circuit networks: every red/green network in the area with its current signal values and member
entities, plus each wired entity's logic as readable text (decider 'IF ... THEN ...', arithmetic 'out = a * b',
constant combinator signals, enable/disable conditions, read modes) and exact wire connections (e.g.
output_red -> inserter#123:red). Use it to debug why something is or isn't triggering. Also drawn as a graph in the dashboard.`,
      inputSchema: {
        surface,
        position,
        radius: z.number().optional().describe('Search radius (default 20).'),
        tag,
        refs: z
          .array(z.string())
          .optional()
          .describe(
            "Start from these entities ('name#unit_number' or '[gps=x,y,surface]') and follow their wires instead of searching an area."
          ),
        network_id: z.number().int().optional().describe('Only report this circuit network id.'),
        limit: z.number().int().default(60),
        player,
      },
    },
    (args) => wrap(() => service.circuits(args))
  )

  server.registerTool(
    'show_area_map',
    {
      description: `Draw a top-down map of machines in an area colored by status (working / starved for ingredients / output
blocked / power problems) in the dashboard, to spot bottlenecks visually. Returns a status summary; share the
dashboard URL from open_dashboard with the user to view it.`,
      inputSchema: {
        surface,
        position,
        radius: z.number().optional().describe('Radius in tiles (default 40, max 400).'),
        tag,
        include_belts: z.boolean().default(true),
        player,
      },
    },
    (args) =>
      wrap(async () => {
        const result = await service.map(args)
        const machines = Array.isArray(result.machines)
          ? (result.machines as { status: string }[])
          : []
        const counts: Record<string, number> = {}
        for (const m of machines) counts[m.status] = (counts[m.status] ?? 0) + 1
        return {
          surface: result.surface,
          center: result.center,
          radius: result.radius,
          machine_count: machines.length,
          status_counts: counts,
          dashboard: `${dashboardUrl}#/map`,
        }
      })
  )

  server.registerTool(
    'advance_ticks',
    {
      description: `Run the paused copy of the game forward N ticks and pause it again, so you can re-read circuit signals/machine
states and watch behavior over time. Only affects the private copy, which the dashboard and other agents share. The
next reload (a new save when reload_on_save is on, or load_save) resets it.`,
      inputSchema: {
        ticks: z
          .number()
          .int()
          .default(60)
          .describe('Game ticks to simulate (60 = 1 second, max 36000).'),
      },
    },
    ({ ticks }) => wrap(() => service.advanceTicks(ticks))
  )

  server.registerTool(
    'get_power_stats',
    {
      description: `Electric networks per surface: consumption (without accumulator charging) vs production and generator capacity,
load, satisfaction, accumulator charge and runtime on stored energy, lightning income on Fulgora, top consumers and
producers, and warnings: overloaded (demand exceeds supply), near_capacity (load at 90% or more), lightning_deficit
(hourly lightning plus generators below hourly demand), night_shortfall (solar network whose accumulators can't cover the
night at current consumption, with how many more it needs), draining (accumulators under 25% and discharging). Networks
joined by a closed power switch are one row. Also shown in the dashboard.`,
      inputSchema: {
        surface: z.string().default('*').describe("Surface, or '*' for all."),
        precision: z
          .enum(['five_seconds', 'one_minute', 'ten_minutes', 'one_hour'])
          .default('one_minute'),
      },
    },
    (args) => wrap(() => service.power(args))
  )

  server.registerTool(
    'get_research',
    {
      description: `Research planner: the research queue with units remaining and an ETA per tech (and cumulative), the
research rate (measured from science pack consumption) against lab capacity, eSPM (research output counted by the
game, with lab productivity) and SPM (packs used per minute), labs by type and quality with statuses,
each science pack of the current tech with what labs need at full capacity vs production and consumption, and what
limits research: a science pack (delivery when production covers need but labs don't get the packs, with the research
rate fixing it would allow; production when production is the cap, with the shortfall per minute, the other packs
about as short, and how many labs wait on it), the labs themselves, power,
or nothing queued. Queued techs are estimated from pack supply. Supply counts a pack's machines at full capacity
when they are backed up (labs aren't taking what they make). Packs that spoil (eg. agricultural) report their
freshness in the labs, and need is divided by it because stale packs give less research. For why a pack is short,
call find_bottleneck. The queue ETA covers the techs before the first
one that can't be researched, which is reported as blocked with how many techs are stuck behind it and the pack it
lacks. Also shown in the dashboard.`,
      inputSchema: {
        window: z
          .enum(['10m', '1h'])
          .default('10m')
          .describe('Averaging window for science pack production and consumption.'),
      },
    },
    (args) => wrap(() => service.research(args))
  )

  server.registerTool(
    'find_bottleneck',
    {
      description: `Bottleneck diagnosis: traces why research (target 'research', the default) or an item is slow, step by
step from the target down to the root cause, using machine statuses and production stats on every surface. Each step
has a verdict: no_power, depleted, starved (follows the ingredient the starved machines are missing), backed_up
(consumers aren't taking it), byproduct (another output of the recipe backs up and stalls it), under_built (with how
many machines to add, using the existing setup), ok, idle, imported (made on another surface), delivery (enough is
made but it doesn't reach the machines: belts/inserters/bots on one surface, rockets/platforms/trains between
surfaces), stale (science packs arrive too spoiled; stale packs give less research), raw, or not_made. Research starts
from get_research's limit and also traces every other short pack. Other problems found on the way are listed under
also. Statuses are a snapshot from the save. Start here for "why is X slow" questions. Also shown in the dashboard.`,
      inputSchema: {
        target: z
          .string()
          .default('research')
          .describe(
            "'research', or an item or fluid name, eg. 'rocket-part' or 'processing-unit'."
          ),
        surface: z
          .string()
          .optional()
          .describe(
            'Surface for an item target. Default: the surface with the most capacity making it.'
          ),
        rate: z
          .number()
          .positive()
          .optional()
          .describe(
            'Target rate per minute for an item target. Default: none, the trace explains why the machines run below capacity.'
          ),
        window: z
          .enum(['10m', '1h'])
          .default('10m')
          .describe('Averaging window for production and consumption.'),
      },
    },
    (args) => wrap(() => service.bottleneck(args))
  )

  server.registerTool(
    'get_quality',
    {
      description: `Quality overview: where quality comes from and where it ends up, on every surface (or one).
sources: machine groups with a quality chance (quality modules) that aren't in a loop, with the chance, the output
share per quality (2.1 rules read from the game, capped at the best unlocked quality), expected uncommon+ per minute
at full speed, and measured output per quality (per minute and lifetime). loops: upcycling loops found by recipe (a
recycler with quality on X-recycling plus machines crafting X on the same surface, or a recycler with quality on a
self-recycling recipe), with crafters, statuses, chances, and item flows per tier, the loop's recyclers (any
quality), the expected yield of top-quality items per normal item of input, measured top-quality output, and stalls
per tier (missing: a tier's ingredients pile up with no crafter for that tier; backed_up; no_power; starved on the
normal tier; plus a recycler stall when the recyclers are backed up or out of power). stock: uncommon+ items held
(logistic network storage, player inventories) vs placed, upgrades (idle better-quality machines and modules that
could replace lower-quality ones in groups that keep up, with the gain: speed, productivity, quality, or power), and
quality modules doing nothing because the recipe blocks quality. Flows are surface-wide. Also shown in the dashboard.`,
      inputSchema: {
        surface: z.string().optional().describe('Only this surface. Default: every surface.'),
        window: z
          .enum(['10m', '1h'])
          .default('10m')
          .describe('Averaging window for production and consumption.'),
      },
    },
    (args) => wrap(() => service.quality(args))
  )

  server.registerTool(
    'get_defense',
    {
      description: `Defense and pollution per planet (every planet with enemies or a pollutant, or one). Platforms aren't
included (get_space_platforms covers their turrets). Threat: evolution, enemy counts, expansion. pollution (spores on
Gleba): emitted vs absorbed per minute over 1h/10h/50h, growing when emitted is more than 5% above absorbed over 10h,
top emitters, absorbers (tiles, trees, spawners), spawners inside the cloud (they send the attacks), cloud size in
chunks. advice: where to cut emissions, ranked by saving per minute: efficiency modules in free module slots, and
researched machines with lower emissions per item made, with built-in productivity (eg. steel furnace to electric
furnace; electric machines never get fuel-burning targets). Group emissions are estimates (each machine type's measured emissions split by modeled rate). module_pollution: how much a group's
speed and productivity modules add (a trade-off, not ranked). ammo: turrets and spidertrons grouped by loaded ammo,
with researched ammo that kills the planet's live enemies at least 1.25x faster (real damage, damage types, enemy
resistances, and research bonuses), plus area ammo that hits groups. turrets, spidertrons (ammo, auto-targeting,
defense equipment), artillery (shells, range with research, spawners in range), land mines (placed, lost, not
rebuilt). warnings: empty turrets, weak ammo, turrets without power or fluid, turrets or spidertron equipment whose
damage type the enemies resist 50%+ on average, spidertrons without ammo or that only fire with a driver, with gps.
losses: buildings destroyed by enemies per window, plus kills. hot_spots: clusters of attack evidence (remnants, damaged buildings,
ghosts waiting to be built next to them) and empty or unpowered turrets, with gps and distance to the nearest spawner.
The surface map is only drawn in the dashboard.`,
      inputSchema: {
        surface: z
          .string()
          .optional()
          .describe(
            "Only this planet (eg. 'nauvis', 'gleba'). Default: every planet with enemies or a pollutant."
          ),
      },
    },
    (args) =>
      wrap(async () => {
        const report = await service.defense(args)
        // The map holds thousands of points. Only the dashboard draws it.
        return {
          ...report,
          surfaces: report.surfaces.map((entry) => ({ ...entry, map: undefined })),
        }
      })
  )

  server.registerTool(
    'get_lifetime_stats',
    {
      description: `Totals since the save started, for every surface (or one). Rows are split by quality (no quality field means
normal). totals: items produced and recycled, enemies killed, asteroids destroyed, player deaths, entities built, mined,
and lost. flows: items and fluids produced and used (used is everything consumed, so ammo counts both firing and
crafting). recycled: items recycled, by what each standing recycler is set to now, plus earlier (unknown items the same recyclers
took before). It's an estimate, and removed recyclers aren't counted. kills: by enemy type, asteroids, nature (trees, rocks), and other. weapons: kills and damage per turret type and
trains. The game only keeps those on standing turrets and existing trains, and unattributed is the rest (mines, grenades,
spidertrons, players, destroyed turrets). It can't say which weapon killed which enemy. land_mines: placed now, exploded,
and destroyed without exploding. Kills by mines aren't recorded. lost: own entities destroyed. building: built and mined
per entity. rockets: launches and cargo (always the whole save, without quality). notable: atomic bombs, grenades, fish,
eggs, etc. pollution: emitted and absorbed per planet. The game doesn't record eggs hatched, distance traveled by trains,
or items lost inside destroyed chests. Also shown in the dashboard.`,
      inputSchema: {
        surface: z.string().optional().describe('Only this surface. Default: every surface.'),
        items: z
          .array(z.string())
          .optional()
          .describe(
            'Only these items/fluids in flows (internal names). Default: the most produced.'
          ),
        limit: z.number().int().min(1).default(30).describe('Rows per list. Totals are never cut.'),
      },
    },
    ({ items, limit, ...args }) =>
      wrap(async () => {
        const { _source, ...report } = await service.lifetime(args)
        return { ...trimLifetimeReport(report, limit, items), _source }
      })
  )

  server.registerTool(
    'get_achievements',
    {
      description: `Achievements: unlocked state and unlock date (from Steam's local cache), progress toward counters (from
achievements.dat, which counts across all games), and whether each one can still be earned in the loaded save, with the
reason when it can't: achievements disabled (console commands or map editor), no enemies, game already cleared, rocket already launched, over a time
limit (eg. Express delivery's 40 hours), built a forbidden entity, or researched in the wrong order. Lazy bastard's
hand-craft count and a few other per-game trackers aren't readable and show as unverifiable. Read-only: nothing is
unlocked or changed. Also shown in the dashboard.`,
      inputSchema: {
        status: z
          .enum(ACHIEVEMENT_STATUSES)
          .optional()
          .describe('Only achievements with this status.'),
        name: z
          .string()
          .optional()
          .describe('Only achievements whose internal or display name contains this text.'),
      },
    },
    ({ status, name }) =>
      wrap(async () => {
        const { _source, ...report } = await service.achievements({})
        return { ...filterAchievements(report, status, name), _source }
      })
  )

  server.registerTool(
    'get_logistics',
    {
      description: `Logistic robot networks: logistic and construction robots (total/available), robots charging and waiting to charge
with the busiest roboports, storage chest space and top stored items, and requests robots haven't filled yet (requester
and buffer chests, characters). Each unfulfilled item has the missing count, requester [gps] locations and a likely cause:
not_in_network, insufficient_stock, robots_busy, charging_congestion or in_progress. One network gets every unfulfilled
item; several networks get the top 15 overall. Personal roboports (characters, spidertrons, vehicles) only report robot
counts: their requests are not listed and they don't count toward that limit. Rocket-fed requests (space platform hub, cargo landing pad) are excluded.
in_progress means the stock and free robots exist and delivery just hasn't happened yet. Also shown in the dashboard.`,
      inputSchema: {
        surface: z
          .string()
          .optional()
          .describe("Surface name, '*' for all. Default: player's surface."),
        position,
        radius: z
          .number()
          .optional()
          .describe(
            'Only networks with a roboport within this many tiles. Default 32 when a tag or position is given, otherwise the whole surface.'
          ),
        tag,
        player,
      },
    },
    (args) => wrap(() => service.logistics(args))
  )

  server.registerTool(
    'get_space_platforms',
    {
      description: `Space Age platforms: state (on_the_path, waiting_at_station, no_path, ...), where it's stopped or its route
with progress, speed in km/s, weight, whether it's waiting on a rocket delivery from the planet, and flagged problems
(no path or schedule, waiting on delivery, thrusters out of fuel, turrets without
ammo, full hub). Without platform: a summary of every platform. With platform: also its schedule with wait
conditions, hub requests not yet delivered, thruster statuses and fuel, fuel/oxidizer/asteroid chunk/ammo flows over
the window, turrets and ammo, and hub inventory. Also shown in the dashboard.`,
      inputSchema: {
        platform: z
          .string()
          .optional()
          .describe(
            "Platform name or its surface name. Case-insensitive; rich-text icons match by item name ('thruster' finds '[item=thruster] Ferry') and 'ferry' also matches. Omit for a summary of every platform."
          ),
        window: z
          .enum(HISTORY_WINDOWS)
          .default('10m')
          .describe('Window for flow rates, like the in-game statistics tabs.'),
      },
    },
    (args) => wrap(() => service.platforms(args))
  )

  server.registerTool(
    'get_trains',
    {
      description: `Trains and train stations. Summary: train counts by state, trains needing attention (flagged: no_path,
destination_full, no_schedule; also listed: waiting at a signal with the signal's [gps], manual control), and one row
per station name and surface with stop count, total train limit, trains assigned, heading there, and queued (heading
there and waiting at a signal or blocked by a full destination), and whether it's full. With station: also its stops
(limit, count, priority, status), trains heading there, and trains whose schedule includes it. With train: also its
schedule with wait conditions, cargo, locomotives and wagons, and path progress. The game doesn't record how long a
train has waited, so long signal waits aren't flagged. Also shown in the dashboard.`,
      inputSchema: {
        surface: z.string().optional().describe('Surface name. Default: every surface.'),
        station: z
          .string()
          .optional()
          .describe(
            "Station name or part of it. Rich-text icons match by item name, eg. 'iron-ore load' finds '[item=iron-ore] Load'."
          ),
        train: z.number().int().optional().describe('Train id, as listed in the summary.'),
      },
    },
    (args) => wrap(() => service.trains(args))
  )

  server.registerTool(
    'get_belt_flow',
    {
      description: `Belt throughput in an area. Groups belts into runs (connected belts, split at splitters, merges, side-loads
and speed changes) and measures each lane's fill and actual items/s against capacity by following item movement over
several sample pairs spread out in time. Lane states: backed_up (not moving and at least 25% full: the problem is downstream), at_capacity (the
belt itself is the limit), flowing, sparse (under 25% full), empty. States judge belt slots, so a full belt of single
items moving at speed is at_capacity even though items/s is below the stacked capacity. imbalance flags lanes whose flow or fill differ by more than 50%.
Also splitter input/output flow per belt. Capacity uses the belt stack size from research. Sampling advances the
private copy about 11 ticks per sample (56 at the default 6). Other tools and agents see it that much later until the
next reload.
Balancer advice: throughput_limited (splitters may be choking the flow), not_balancing (an output starves while an input is backed up), uneven_parallel_belts and single_lane (where a balancer would help), unnecessary (one belt in and one out, so the splitter does nothing). Advice only sees belts inside the measured area. Splitters with a priority or filter set, and splitters at the edge of the area, are not judged. Also shown in the dashboard.`,
      inputSchema: {
        surface,
        position,
        radius: z
          .number()
          .positive()
          .optional()
          .describe('Radius in tiles around the position/tag (default 16, max 48).'),
        tag,
        item: z.string().optional().describe('Only runs carrying this item.'),
        samples: z
          .number()
          .int()
          .min(1)
          .max(20)
          .default(6)
          .describe('Sample pairs to average (more is steadier but slower).'),
        player,
      },
    },
    (args) => wrap(() => service.beltFlow(args))
  )

  server.registerTool(
    'get_history',
    {
      description: `Time series from the game's statistics graphs (what the in-game production and electric network windows draw).
Use it to see trends: is a product's output dropping, when did a shortage start, does power dip at night (solar).
kind 'items': produced/consumed per minute per item or fluid, all surfaces combined (default: top items by production).
kind 'power': watts per generator type and per consumer type on a surface's main electric network.
Values are oldest-first, one per sample_seconds. Also drawn as graphs on the dashboard's #/statistics page.`,
      inputSchema: {
        kind: z.enum(['items', 'power']).default('items'),
        window: z
          .enum(HISTORY_WINDOWS)
          .default('1h')
          .describe('Time span, like the in-game statistics tabs.'),
        names: z
          .array(z.string())
          .optional()
          .describe("Items/fluids to include (kind 'items'). Default: the most produced items."),
        surface: z
          .string()
          .optional()
          .describe(
            "Surface for kind 'power' (default: the player's surface), or to limit kind 'items' (default: all)."
          ),
        top: z
          .number()
          .int()
          .default(6)
          .describe("How many series to return; for power the rest fold into 'other'."),
        points: z
          .number()
          .int()
          .default(30)
          .describe('Values per series (10 to 300). Fewer points average neighboring samples.'),
      },
    },
    (args) => wrap(() => service.call('history', args))
  )

  server.registerTool(
    'list_map_tags',
    {
      description:
        'All map (chart) tags with positions. Users often label build areas with tags, which other tools accept via `tag`.',
    },
    () => wrap(() => service.call('map_tags'))
  )

  server.registerTool(
    'lookup_recipe',
    {
      description: `Recipe data from the game: ingredients, products, crafting time, categories, which machines can craft it,
allowed module effects, max productivity, research productivity, unlocked state. Also resolves names.`,
      inputSchema: {
        item: z
          .string()
          .optional()
          .describe('Item/fluid to find recipes for (producers and consumers).'),
        recipe: z.string().optional().describe('Exact recipe name.'),
        search: z.string().optional().describe('Substring search across recipe/item names.'),
      },
    },
    ({ item, recipe, search }) =>
      wrap(async () => {
        const calc = await service.calculator()
        const recipes = calc.recipes
        const list = <T>(v: T[] | Record<string, never>) => (Array.isArray(v) ? v : [])
        const describe = (name: string) => {
          const r = recipes[name]!
          return {
            recipe: name,
            time_seconds: r.energy,
            ingredients: Object.fromEntries(list(r.ingredients).map((i) => [i.name, i.amount])),
            products: Object.fromEntries(
              list(r.products).map((p) => [p.name, Math.round((p.base_average ?? 0) * 1e4) / 1e4])
            ),
            categories: r.categories,
            machines: calc.machineCandidates(name),
            unlocked: r.enabled,
            research_productivity: r.research_productivity,
            maximum_productivity: r.maximum_productivity,
            allowed_effects: Object.entries(r.allowed_effects ?? {})
              .filter(([, v]) => v)
              .map(([k]) => k),
            surface_conditions: r.surface_conditions ?? null,
          }
        }
        if (recipe) {
          if (!recipes[recipe]) throw new UserError(`Unknown recipe '${recipe}'.`)
          return describe(recipe)
        }
        if (item) {
          const producers = calc.recipeOptions(item)
          const consumers = Object.entries(recipes)
            .filter(
              ([, r]) =>
                !r.hidden &&
                !r.categories.includes('recycling') &&
                list(r.ingredients).some((i) => i.name === item)
            )
            .map(([n]) => n)
          if (!producers.length && !consumers.length)
            throw new UserError(`No recipes produce or use '${item}'. Try search=...`)
          return {
            item,
            default_recipe: calc.defaultRecipe(item),
            produced_by: producers.map(describe),
            used_by: consumers.sort().slice(0, 60),
            mined_from: calc.mined.get(item) ?? null,
          }
        }
        if (search) {
          const needle = search.toLowerCase()
          const names = Object.keys(recipes)
            .filter((n) => n.includes(needle) && !n.includes('recycling'))
            .sort()
          const items = [
            ...new Set(Object.values(recipes).flatMap((r) => list(r.products).map((p) => p.name))),
          ]
            .filter((n) => n.includes(needle))
            .sort()
          return { recipes: names.slice(0, 60), items: items.slice(0, 60) }
        }
        throw new UserError('Pass item, recipe or search.')
      })
  )

  server.registerTool(
    'calculate_ratios',
    {
      description: `Compute a full production chain: machines needed per recipe (exact and rounded up), input/output rates,
raw resource needs, drill counts, byproducts and power. Uses the game's actual prototype data, the player's research
productivity bonuses and recipe productivity caps, quality crafting speeds, module effects by quality and Space Age
beacon diminishing returns. Module syntax: 'productivity-module-3@legendary', '2x speed-module-3'.
The chain is drawn as a flow diagram in the dashboard.`,
      inputSchema: {
        targets: z
          .record(z.string(), z.number())
          .describe(
            "Desired output rates per MINUTE, e.g. {'electronic-circuit': 600}. For per-second multiply by 60."
          ),
        machine_defaults: machineSetup
          .optional()
          .describe(
            "Default machine setup for every recipe. Machines that can't craft a recipe fall back to the fastest unlocked one."
          ),
        recipe_setups: z
          .record(z.string(), machineSetup)
          .optional()
          .describe('Per-recipe (or per-item) setup overrides, keyed by recipe or item name.'),
        use_factory_setups: z
          .boolean()
          .default(false)
          .describe(
            "Use the most common machine/module/beacon setup actually built in the player's factory for each recipe, where one exists."
          ),
        recipe_choices: z
          .record(z.string(), z.string())
          .optional()
          .describe(
            "Pick a specific recipe for an item, e.g. {'iron-plate': 'casting-iron', 'petroleum-gas': 'advanced-oil-processing'}."
          ),
        raw_items: z
          .array(z.string())
          .optional()
          .describe(
            "Treat these items as supplied from outside (e.g. from the main bus or another planet); don't expand them."
          ),
        planet: z
          .string()
          .optional()
          .describe("Planet for surface-condition checks on machines (e.g. 'vulcanus')."),
        drill: z
          .string()
          .optional()
          .describe('Mining drill to use for ore estimates (default: fastest unlocked).'),
      },
    },
    (args) =>
      wrap(async () => {
        const { flows: _flows, ...result } = await service.ratios(args)
        return { ...result, dashboard: `${dashboardUrl}#/ratios` }
      })
  )

  server.registerTool(
    'compare_module_setups',
    {
      description: `Compare machine/module/beacon setups for one recipe: effective speed, productivity, output per machine,
machines needed for a target, and power. Handy for 'is it better to use prod modules + speed beacons here?'.`,
      inputSchema: {
        recipe: z.string(),
        setups: z.array(machineSetup).describe('Candidate setups to compare for this recipe.'),
        target_per_min: z
          .number()
          .optional()
          .describe(
            "Desired output of the recipe's main product per minute (to compute machine counts)."
          ),
      },
    },
    ({ recipe, setups, target_per_min }) =>
      wrap(async () => {
        const calc = await service.calculator()
        const r = calc.recipes[recipe]
        if (!r) throw new UserError(`Unknown recipe '${recipe}'.`)
        const products = Array.isArray(r.products) ? r.products : []
        const ingredients = Array.isArray(r.ingredients) ? r.ingredients : []
        const main = r.main_product ?? products[0]?.name ?? recipe
        const comparisons = setups.map((setup) => {
          try {
            const row = calc.makeRow(recipe, main, {}, { [recipe]: setup }, {})
            const perCraft = calc.netOutputs(recipe, row.productivity).get(main) ?? 0
            const perMachine = perCraft * ((row.speed * 60) / r.energy)
            const watts =
              calc.machines[row.machine]!.energy_usage_watts * (1 + (row.effects.consumption ?? 0))
            const entry: Record<string, unknown> = {
              setup,
              machine:
                row.machine + (row.machineQuality !== 'normal' ? `@${row.machineQuality}` : ''),
              modules: row.modules,
              beacons: row.beacons,
              effective_speed: Math.round(row.speed * 1e4) / 1e4,
              productivity: Math.round(row.productivity * 1e4) / 1e4,
              quality_chance: Math.round((row.effects.quality ?? 0) * 1e4) / 1e4,
              [`${main}_per_min_per_machine`]: Math.round(perMachine * 1e3) / 1e3,
              power_kw_per_machine: Math.round(watts / 100) / 10,
              notes: row.notes.length ? row.notes : null,
            }
            if (target_per_min && perMachine) {
              const exact = target_per_min / perMachine
              entry.machines_for_target = Math.round(exact * 1e3) / 1e3
              entry.power_mw_for_target = Math.round((watts * exact) / 1e3) / 1e3
              entry.ingredient_use_per_min = Object.fromEntries(
                ingredients.map((i) => [
                  i.name,
                  Math.round(((i.amount * target_per_min) / perCraft) * 1e3) / 1e3,
                ])
              )
            }
            return entry
          } catch (err) {
            return { setup, error: (err as Error).message }
          }
        })
        return { recipe, main_product: main, comparisons }
      })
  )

  server.registerTool(
    'open_dashboard',
    {
      description: `Get the URL of the local visual dashboard (save overview, power networks, research planner, quality overview, defense and pollution, lifetime stats, achievements, production flow diagrams, machine status heatmaps,
logistic networks, space platforms, trains, belt flow, circuit network graphs, ratio calculator). Share it with the user when a visual would help; it updates live as you call tools.`,
    },
    () =>
      wrap(async () => ({
        url: dashboardUrl,
        views: [
          '#/overview',
          '#/statistics',
          '#/lifetime',
          '#/power',
          '#/research',
          '#/bottleneck',
          '#/quality',
          '#/defense',
          '#/achievements',
          '#/ratios',
          '#/machines',
          '#/logistics',
          '#/platforms',
          '#/trains',
          '#/belts',
          '#/map',
          '#/circuits',
        ],
      }))
  )

  server.registerTool(
    'run_lua',
    {
      description: `Escape hatch for questions the other tools can't answer. Runs against the private copy, which the dashboard
and other agents share. Changes are discarded on the next reload (a new save when reload_on_save is on, or load_save).`,
      inputSchema: {
        code: z
          .string()
          .describe(
            "Lua code run in the game's context. Use out(x) to return data. Prelude helpers are available (player, force, get_surface, gps, ...)."
          ),
      },
    },
    ({ code }) =>
      wrap(async () => {
        try {
          return await backend.runBody(code, {})
        } catch (err) {
          throw new UserError((err as Error).message)
        }
      })
  )

  return server
}
