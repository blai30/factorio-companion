# factorio-companion

Companion app for Factorio with a local dashboard and an [MCP](https://modelcontextprotocol.io) server for AI agents (Claude Code, Claude Desktop, VS Code Copilot, etc). It reads your saves with no mods and helps with production bottlenecks, ratios, modules/beacons/quality, circuit network debugging, power, and more. Built with TypeScript, Node.js, React, Tailwind CSS, and visx.

Made for Factorio 2.x + Space Age (vanilla 2.x works too).

![Dashboard overview](docs/screenshots/overview.png)

## How it works

```
 You play Factorio normally --save--> saves\MyGame.zip
                                          | (copied, never modified)
                                          v
 factorio-companion --RCON--> hidden headless Factorio (localhost only)
   |        |                 running a paused COPY of your save
   |        +--> dashboard at http://127.0.0.1:7323
   +--MCP at http://127.0.0.1:7323/mcp--> AI agents
```

Start the app and leave it running next to the game. It loads your newest save (or the one you pick in Settings) into a hidden headless Factorio server using the `factorio.exe` you already have (Steam allows running it alongside the game). The copy is paused, and every answer reflects your factory exactly as saved. When you save (Ctrl+S or autosave), the app reloads the copy in the background and the dashboard updates. Turn off "Reload when I save" in Settings to keep the copy as it is while an agent works on it.

- Your saves, mods, settings, and blueprints are never written to. The app only reads `saves\*.zip` and `mods\mod-list.json` / `mod-settings.dat` / mod zips, and copies them to `%LOCALAPPDATA%\factorio-companion`
- For the Achievements page, the app also reads (never writes) your `achievements.dat` from Steam's userdata folder and Steam's achievement cache in `appcache\stats`
- No mods are added. Nothing is sent to the game you're playing. Achievements aren't affected
- The headless server listens on `127.0.0.1` only, with a random port, RCON password, and game password. It runs at below-normal CPU priority
- The copy stays loaded while the app runs (a second copy of your factory in RAM)
- Loading a large save takes a few seconds. Later queries take milliseconds
- Lower the autosave interval in Factorio's settings to keep the app closer behind you

## Install

Requires Windows, [Node.js](https://nodejs.org) 26 or newer, and Factorio.

1. Download the zip from the [latest release](https://github.com/blai30/factorio-companion/releases/latest) and extract it.
2. Run `factorio-companion.cmd`. The dashboard opens at http://127.0.0.1:7323.
3. Pick the save to watch on the Settings page. The default is the newest save.

To update, close the app and replace the folder with the new version. Settings are kept in `%LOCALAPPDATA%\factorio-companion`.

### Settings

- Save to watch: the newest save, or a specific one. Pick a specific one if you have more than one playthrough
- Include autosaves: also follows autosaves from the same playthrough as the chosen save. Autosaves from other games are ignored
- Reload when I save: on by default. When off, the copy stays the same while you keep playing and saving. Click "Load latest" in the sidebar or ask the agent to load your latest save. The dashboard and all agents share the copy
- Path to `factorio.exe` and the Factorio data folder: detected by default

An agent can load another save with `load_save`. That lasts until the app restarts or you save the Settings page.

## Connecting agents

The app must be running first.

### Claude Code

```powershell
claude mcp add --transport http factorio http://127.0.0.1:7323/mcp
```

Run this in a folder just for your game (eg. `C:\Users\you\Factorio`) and start `claude` there. Claude Code keeps sessions and memory per folder, and the server is only added to the folder you run the command in.

### VS Code (Copilot agent mode)

Add this to your user MCP config:

```json
{
  "servers": {
    "factorio": {
      "type": "http",
      "url": "http://127.0.0.1:7323/mcp"
    }
  }
}
```

### Claude Desktop

Claude Desktop only supports stdio servers. It uses a bridge that forwards to the running app. The bridge never starts Factorio itself. Add this to `%APPDATA%\Claude\claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "factorio": {
      "command": "node",
      "args": ["C:\\path\\to\\factorio-companion\\server\\index.js", "--stdio"]
    }
  }
}
```

## Dashboard

The app serves a dashboard at http://127.0.0.1:7323. The sidebar shows the loaded save and how old it is, and the open page reloads after each save (unless "Reload when I save" is off). Pages with agent results update as the agent calls tools. Each page also has its own form for running queries without an agent.

- Overview: play time, eSPM and SPM, planets and platforms, research, power by source, production and power graphs, top production, shortfalls, productivity research, and mods
- Statistics: production, consumption, and electricity graphs from 5 seconds to 1000 hours (the same history as the in-game statistics windows)
- Lifetime stats: totals since the save started for items and fluids produced and used (split by quality), items recycled, kills by enemy and by turret type, land mines exploded, player deaths, losses, entities built and mined, rocket cargo, and pollution
- Power: every electric network with usage, capacity, load, accumulator charge and runtime, and lightning income on Fulgora, plus warnings for overloaded or near-capacity networks, lightning that doesn't keep up, solar that won't last the night, and draining accumulators
- Research: queue with an ETA per tech, eSPM and SPM, lab capacity, science pack supply against what labs need (stale packs count for less), and what limits research
- Bottleneck: why research or an item is slow, traced step by step down to the root cause (starved machines, backed-up lines, missing power, under-built steps with how many machines to add, shipping between planets, stale science packs), plus other problems found on the way
- Quality: where quality comes from (machines with quality modules and their odds per tier, upcycling loops with yield and stalls per tier), uncommon+ items held vs placed, and which idle quality machines and modules to put in machines that keep up
- Defense: enemies and evolution per planet, pollution or spores emitted vs absorbed and which spawners the cloud reaches, where to cut emissions (efficiency modules in free slots, cleaner machines), turrets, spidertrons, artillery, and land mines, better ammo judged by real damage against the local enemies and your research, damage types the enemies resist, losses over time, and attack hot spots on a map
- Achievements: unlocked achievements with dates, progress toward counters, and which ones the loaded save can still earn, with the reason when it can't (eg. the game was already cleared, a time limit passed, achievements are disabled by console commands or the map editor)
- Production chain: flow diagram and machine counts from `calculate_ratios`
- Machines: machine groups with a status bar per group (working, starved, output blocked, power)
- Logistics: robot networks with charging, storage, and unfilled requests with likely causes, plus personal roboports in a compact table
- Space platforms: every platform's state, route, and problems, with a detail page for the schedule, supply flows, hub, and turrets
- Trains: trains needing attention and every station's limit and traffic, with detail pages for a station or a train
- Belts: belt runs on a map colored by state, with fill and measured items/s per lane and splitter flow, plus balancer advice
- Status map: top-down map of an area with machines colored by status and an optional roboport coverage layer (drag to pan, scroll to zoom)
- Circuit networks: wiring drawn at real map positions, combinator logic, and live signals per network

Items, machines, planets, signals, and technologies show their in-game icons and names, in your game's language. These are read straight from your Factorio install (`data\*\graphics` and `data\*\locale`) and never copied into this repo.

Ask the agent to "open the dashboard" to get the link from `open_dashboard`.

|                                                                             |                                                                    |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| ![Statistics](docs/screenshots/statistics.png) Statistics                   | ![Lifetime stats](docs/screenshots/lifetime.png) Lifetime stats    |
| ![Achievements](docs/screenshots/achievements.png) Achievements             | ![Bottleneck](docs/screenshots/bottleneck.png) Bottleneck          |
| ![Production chain](docs/screenshots/production-chain.png) Production chain | ![Machines](docs/screenshots/machines.png) Machines                |
| ![Quality](docs/screenshots/quality.png) Quality                            | ![Research](docs/screenshots/research.png) Research                |
| ![Power](docs/screenshots/power.png) Power                                  | ![Logistics](docs/screenshots/logistics.png) Logistics             |
| ![Belts](docs/screenshots/belts.png) Belts                                  | ![Trains](docs/screenshots/trains.png) Trains                      |
| ![Circuit networks](docs/screenshots/circuits.png) Circuit networks         | ![Status map](docs/screenshots/map.png) Status map                 |
| ![Defense](docs/screenshots/defense.png) Defense                            | ![Space platforms](docs/screenshots/platforms.png) Space platforms |
| ![Settings](docs/screenshots/settings.png) Settings                         |                                                                    |

## Tools

| Tool                                 | What it's for                                                                                                                                                                                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_game_status`                    | Save name and age, planets/platforms, player position, research, productivity bonuses                                                                                                                                                                                           |
| `get_production_stats`               | Real production/consumption per minute (like the in-game stats window), deficits                                                                                                                                                                                                |
| `find_machines`                      | Machines grouped by recipe and setup, with modules, beacons, effective speed/productivity, status (`item_ingredient_shortage`, `full_output`, etc), and locations                                                                                                               |
| `inspect_entities`                   | Entities near a position or map tag, or under the cursor: inventories, fluids, inserter targets, wires, control behavior                                                                                                                                                        |
| `inspect_circuit_network`            | Circuit networks with live signal values, readable combinator logic (`IF a >= 5 AND ... THEN ...`), and exact wiring                                                                                                                                                            |
| `show_area_map`                      | Machine statuses in an area, drawn on the dashboard's status map                                                                                                                                                                                                                |
| `advance_ticks`                      | Steps the paused copy forward N ticks to watch circuits/machines change (the dashboard and every agent see it until the next reload)                                                                                                                                            |
| `get_power_stats`                    | Electric networks: consumption, capacity, load, accumulators, top consumers and generators, and warnings (overloaded, near capacity, lightning short of demand, solar short at night, accumulators draining)                                                                    |
| `get_research`                       | Research queue ETA, eSPM and SPM, research rate vs lab capacity, science pack supply vs need, and what limits research (a short pack, lab count, or power)                                                                                                                      |
| `find_bottleneck`                    | Why research or an item is slow: a chain from the target down to the root cause (no power, starved, backed up, under-built with machines to add, shipping between surfaces, stale science packs), plus other problems found on the way                                          |
| `get_quality`                        | Quality sources with odds per tier, upcycling loops (craft + recycle, self-recycling) with yield and stalls per tier, uncommon+ items held vs placed, and upgrades from idle quality machines and modules                                                                       |
| `get_defense`                        | Enemies, evolution, pollution or spores emitted vs absorbed, spawners in the cloud, where to cut emissions, turrets, spidertrons, artillery, and land mines (empty, unpowered, weaker ammo than researched by real damage, resisted damage types), losses, and attack hot spots |
| `get_lifetime_stats`                 | Totals since the save started: produced and used by quality, items recycled, kills by enemy and by turret type, player deaths, losses, built and mined, rocket cargo, and pollution                                                                                             |
| `get_achievements`                   | Unlocked achievements, progress, and what the loaded save can still earn (with the reason when it can't)                                                                                                                                                                        |
| `get_logistics`                      | Logistic robot networks: robots, charging queues, storage, and requests robots haven't filled, each with a likely cause                                                                                                                                                         |
| `get_space_platforms`                | Space platforms: state, route, speed, schedule, hub requests waiting on rockets, thrusters and fuel, asteroid chunks, turret ammo, and flagged problems                                                                                                                         |
| `get_trains`                         | Trains and stations: stuck trains, trains waiting at signals, station limits vs trains assigned, heading there, and queued, plus each train's schedule and cargo                                                                                                                |
| `get_belt_flow`                      | Belt throughput in an area: each lane's fill and measured items/s against capacity, backed up vs at capacity, imbalanced lanes, and splitter flow, plus balancer advice (where one is needed or does nothing)                                                                   |
| `get_history`                        | Production and power over time from the in-game statistics graphs (trends, when a shortage started, solar at night)                                                                                                                                                             |
| `list_map_tags`                      | Your map tags. Most tools accept `tag="..."` to target an area you've labeled                                                                                                                                                                                                   |
| `lookup_recipe`                      | Recipe data from the game: producers, consumers, machines, allowed effects                                                                                                                                                                                                      |
| `calculate_ratios`                   | Full production chain from the game's real data: machines, raw inputs, drills, byproducts, power. Handles modules and quality, beacons with diminishing returns, research productivity and caps, and built-in productivity (foundry/EM plant)                                   |
| `compare_module_setups`              | Compares several machine/module/beacon setups for one recipe                                                                                                                                                                                                                    |
| `load_save` / `list_saves_available` | Load the latest save, or analyze a specific one                                                                                                                                                                                                                                 |
| `open_dashboard`                     | Dashboard URL and views                                                                                                                                                                                                                                                         |
| `run_lua`                            | Escape hatch for anything else (runs on the private copy)                                                                                                                                                                                                                       |

The calculator's speed and productivity math was checked against all 628 distinct machine/module/beacon/quality setups in a real Space Age save. It matched the game exactly in every case.

### Tips for asking

- Save (Ctrl+S) right before asking so the agent sees your latest changes. `get_game_status` and the dashboard sidebar show how old the loaded save is.
- Put a map tag on the area you're asking about (eg. "green circuits"), then say "look at my green circuits tag".
- Hovering over an entity when you save lets the agent use `inspect_entities(selected=true)`.
- Results include `[gps=x,y,surface]` strings. Paste one into Factorio chat to ping that exact spot (the dashboard copies them on click).

Example prompts:

- "My blue circuit build on nauvis is underperforming. Find the bottleneck."
- "How many EM plants with legendary prod 3s do I need for 10/s processing units, using my research bonuses?"
- "Is 8 speed beacons + prod modules better than just prod modules for my green circuits?"
- "Why isn't the inserter by the combinator at the tag 'prod modules' ever enabled?"
- "Which items am I short of across all planets?"
- "Is my green circuit belt at capacity or backed up?"
- "Is my legendary loop working? Where does it stall?"
- "I have a lot of uncommon modules lying around. Where should they go?"
- "Where am I getting attacked?"
- "How do I cut my pollution so fewer spawners get hit by it?"
- "Why isn't my mall getting copper cables from the bots?"
- "Why is my Ferry platform stuck at Nauvis?"
- "Why is my iron ore station starved?"
- "Do I need a balancer on my iron smelting line?"
- "Why is my research so slow?"
- "Why am I only making 30 rocket parts a minute? I want 60."

## Configuration

Most people only need the Settings page. Environment variables win over it.

| Variable                             | Default                             |                                          |
| ------------------------------------ | ----------------------------------- | ---------------------------------------- |
| `FACTORIO_EXE`                       | auto (Steam libraries)              | Path to `factorio.exe`                   |
| `FACTORIO_USER_DATA_DIR`             | `%APPDATA%\Factorio`                | Where your saves/mods live (read-only)   |
| `FACTORIO_ACHIEVEMENTS_DAT`          | auto (Steam userdata)               | Path to `achievements.dat` (read-only)   |
| `STEAM_STATS_DIR`                    | auto (`<Steam>\appcache\stats`)     | Folder with Steam's achievement cache    |
| `FACTORIO_COMPANION_HOME`            | `%LOCALAPPDATA%\factorio-companion` | Private working folder (save copy, logs) |
| `FACTORIO_COMPANION_PORT`            | `7323`                              | Dashboard and MCP port                   |
| `FACTORIO_COMPANION_STARTUP_TIMEOUT` | `300`                               | Seconds to wait for a save to load       |

When running from the repo, the app also reads these from a `.env` file in the root (see `.env.example`). Variables set in the environment win over the file, and empty values use the default.

## Development

Requires pnpm. Node runs the TypeScript sources directly (no compile step for the server).

- `pnpm start`: the app from source, on real saves unless `.env` says otherwise
- `pnpm check`: loads the watched save and prints a summary
- `pnpm test`: unit tests (Node test runner)
- `pnpm typecheck`: type-checks the server (`tsconfig.node.json`) and the dashboard (`tsconfig.app.json`)
- `pnpm lint` / `pnpm lint:fix`: oxlint
- `pnpm fmt` / `pnpm fmt:check`: oxfmt
- `pnpm dev`: the app with hot reload for the dashboard (Vite middleware) that restarts on server changes

For repeatable testing, keep a save snapshot out of git in `.dev/factorio/saves/` (eg. `.dev/factorio/saves/Gigafactory.zip`) and copy `.env.example` to `.env`. Its `FACTORIO_USER_DATA_DIR=.dev/factorio` makes the app treat `.dev/factorio` as the Factorio folder, so it only sees that snapshot. Comment it out to go back to your real saves.

### Playing and developing at the same time

`.env.example` also gives the repo its own port (7324) and app folder. The installed app keeps port 7323 and your real saves, and both can run at once.

1. Work on changes with `pnpm dev` at http://127.0.0.1:7324.
2. Run `pnpm install:local` to build the current code into `%LOCALAPPDATA%\Programs\factorio-companion`.
3. Restart the installed app.

### Releasing

1. Add a section for the new version to `CHANGELOG.md` and commit it.
2. Run `pnpm version minor` (or `patch`/`major`). It updates `package.json`, commits, and tags.
3. Run `git push --follow-tags`. GitHub Actions runs the checks and publishes the zip with the changelog section as release notes.

Layout:

- `src/lua/*.lua`: read-only queries run in the game (`prelude.lua` holds the shared helpers)
- `src/calc.ts`: ratio solver over the prototype data from `lua/game_data.lua`
- `src/backend.ts`: headless copy lifecycle
- `src/service.ts`: game operations shared by the MCP tools and the dashboard API
- `src/server.ts`: HTTP server, MCP sessions
- `src/watcher.ts`: save watcher
- `src/playthrough.ts`: tells which playthrough a save belongs to
- `src/stdio-bridge.ts`: stdio bridge for Claude Desktop
- `src/mcp.ts`: MCP tool definitions
- `src/dashboard.ts`: dashboard JSON API and live events
- `src/icons.ts`: finds in-game icons in the Factorio install by name
- `src/locale.ts`: reads in-game display names from the Factorio install
- `src/achievements.ts`: achievement statuses and eligibility rules
- `src/lifetime.ts`: lifetime totals, kill categories, and kills per weapon
- `src/account.ts`, `src/achievements-dat.ts`, `src/steam-stats.ts`: find and parse `achievements.dat` and Steam's achievement cache (read-only)
- `src/shared/types.ts`: types shared with the frontend
- `scripts/package.ts`: builds the release folder
- `web/`: React dashboard (Vite, Tailwind CSS, visx, lucide)

## License

[MIT](LICENSE). Factorio is a trademark of Wube Software. This project isn't affiliated with Wube, and no game assets are included in the code (the icons in the screenshots come from a local install).
