# factorio-agent

[MCP](https://modelcontextprotocol.io) server and local dashboard that let AI agents (Claude Desktop, Claude Code, VS Code Copilot, etc) look at your current Factorio game with no mods. Helps with production bottlenecks, ratios, modules/beacons/quality, circuit network debugging, power, and more. Built with TypeScript, Node.js, React, Tailwind CSS, and visx.

Made for Factorio 2.x + Space Age (vanilla 2.x works too).

## How it works

```
 You play Factorio normally --save--> saves\MyGame.zip
                                          | (copied, never modified)
                                          v
 AI agent <--MCP--> factorio-agent --RCON--> hidden headless Factorio (localhost only)
                          |                  running a paused COPY of your save
                          v
                 dashboard at http://127.0.0.1:7323
```

Snapshot mode (default): when the agent asks something, factorio-agent copies your newest save into its own folder and loads that copy in a hidden headless Factorio server. It uses the same `factorio.exe` you already have (Steam allows running it alongside the game). The game is paused, and every answer reflects your factory exactly as saved. When you save again (Ctrl+S or autosave), the next question reloads automatically.

- Your saves, mods, settings, and blueprints are never written to. The agent only reads `saves\*.zip` and `mods\mod-list.json` / `mod-settings.dat` / mod zips, and copies them to `%LOCALAPPDATA%\factorio-agent`.
- No mods are added. Achievements in your own game aren't affected (Lua only runs on the private copy).
- The headless server listens on `127.0.0.1` only, with a random port, RCON password, and game password. It runs at below-normal CPU priority.
- Loading a large save takes a few seconds. Later queries take milliseconds.

Live mode (optional): talks RCON to a game you're hosting for real-time data. See [Live mode](#live-mode).

## Install

Requires Node.js 22.18 or newer and Factorio installed via Steam (or set `FACTORIO_EXE`).

1. Run `npm install`.
2. Run `npm run build` to build the dashboard.
3. Run `npm run check` to load your newest save and print a summary.

### Claude Desktop

Add this to `%APPDATA%\Claude\claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "factorio": {
      "command": "node",
      "args": ["C:\\Users\\Brian\\Development\\factorio-agent\\src\\index.ts"]
    }
  }
}
```

### Claude Code

```powershell
claude mcp add factorio -- node C:\Users\Brian\Development\factorio-agent\src\index.ts
```

### VS Code (Copilot agent mode)

This repo includes [.vscode/mcp.json](.vscode/mcp.json). Open the folder and start the `factorio` server, or copy that entry into your user MCP config.

## Dashboard

The MCP server also serves a dashboard at http://127.0.0.1:7323. It shows whatever the agent looked at most recently and updates live as the agent calls tools. Each view also has its own form for running queries without an agent.

- Overview: play time, planets and platforms, research, power by source, production and power graphs, top production, shortfalls, productivity research, and mods
- Statistics: production, consumption, and electricity graphs from 5 seconds to 1000 hours (the same history as the in-game statistics windows)
- Production chain: flow diagram and machine counts from `calculate_ratios`
- Machines: machine groups with a status bar per group (working, starved, output blocked, power)
- Logistics: robot networks with charging, storage, and unfilled requests with likely causes, plus personal roboports in a compact table
- Space platforms: every platform's state, route, and problems, with a detail page for the schedule, supply flows, hub, and turrets
- Trains: trains needing attention and every station's limit and traffic, with detail pages for a station or a train
- Belts: belt runs on a map colored by state, with fill and measured items/s per lane and splitter flow, plus balancer advice
- Bottleneck map: top-down map of an area with machines colored by status and an optional roboport coverage layer (drag to pan, scroll to zoom)
- Circuit networks: wiring drawn at real map positions, combinator logic, and live signals per network

Items, machines, planets, signals, and technologies show their in-game icons. These are read straight from your Factorio install (`data\*\graphics`) and never copied into this repo.

Run `npm run dashboard` to use it without an agent. Ask the agent to "open the dashboard" to get the link from `open_dashboard`.

## Tools

| Tool | What it's for |
| --- | --- |
| `get_game_status` | Save name and age, planets/platforms, player position, research, productivity bonuses |
| `get_production_stats` | Real production/consumption per minute (like the in-game stats window), deficits |
| `find_machines` | Machines grouped by recipe and setup, with modules, beacons, effective speed/productivity, status (`item_ingredient_shortage`, `full_output`, etc), and locations |
| `inspect_entities` | Entities near a position or map tag, or under the cursor: inventories, fluids, inserter targets, wires, control behavior |
| `inspect_circuit_network` | Circuit networks with live signal values, readable combinator logic (`IF a >= 5 AND ... THEN ...`), and exact wiring |
| `show_area_map` | Machine statuses in an area, drawn on the dashboard's bottleneck map |
| `advance_ticks` | Steps the paused snapshot forward N ticks to watch circuits/machines change (snapshot only) |
| `get_power_stats` | Electric networks: consumption, production, satisfaction, accumulators, top consumers and generators |
| `get_logistics` | Logistic robot networks: robots, charging queues, storage, and requests robots haven't filled, each with a likely cause |
| `get_space_platforms` | Space platforms: state, route, speed, schedule, hub requests waiting on rockets, thrusters and fuel, asteroid chunks, turret ammo, and flagged problems |
| `get_trains` | Trains and stations: stuck trains, trains waiting at signals, station limits vs trains assigned, heading there, and queued, plus each train's schedule and cargo |
| `get_belt_flow` | Belt throughput in an area: each lane's fill and measured items/s against capacity, backed up vs at capacity, imbalanced lanes, and splitter flow, plus balancer advice (where one is needed or does nothing) |
| `get_history` | Production and power over time from the in-game statistics graphs (trends, when a shortage started, solar at night) |
| `list_map_tags` | Your map tags. Most tools accept `tag="..."` to target an area you've labeled |
| `lookup_recipe` | Recipe data from the game: producers, consumers, machines, allowed effects |
| `calculate_ratios` | Full production chain from the game's real data: machines, raw inputs, drills, byproducts, power. Handles modules and quality, beacons with diminishing returns, research productivity and caps, and built-in productivity (foundry/EM plant) |
| `compare_module_setups` | Compares several machine/module/beacon setups for one recipe |
| `load_save` / `list_saves_available` | Force a reload, or analyze a specific save |
| `open_dashboard` | Dashboard URL and views |
| `run_lua` | Escape hatch for anything else (snapshot copy only, unless explicitly enabled for live) |

The calculator's speed and productivity math was checked against all 628 distinct machine/module/beacon/quality setups in a real Space Age save. It matched the game exactly in every case.

### Tips for asking

- Save first (Ctrl+S) so the agent sees your latest changes. `get_game_status` shows `save_age_minutes`.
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
- "Why isn't my mall getting copper cables from the bots?"
- "Why is my Ferry platform stuck at Nauvis?"
- "Why is my iron ore station starved?"
- "Do I need a balancer on my iron smelting line?"

## Live mode

Live mode needs a game with RCON (one you host):

1. Set RCON in `%APPDATA%\Factorio\config\config.ini` (factorio-agent never edits this file, you make this change yourself):
   ```ini
   local-rcon-socket=127.0.0.1:27015
   local-rcon-password=choose-a-password
   ```
2. In Factorio, go to Multiplayer > Host saved game (you can keep it private and play solo as usual).
3. Run the MCP server with these environment variables:
   ```
   FACTORIO_AGENT_MODE=live
   FACTORIO_RCON_PORT=27015
   FACTORIO_RCON_PASSWORD=choose-a-password
   ```

Any Lua command over RCON disables achievements for that save. All built-in tools are read-only. `advance_ticks` is disabled in live mode, and `run_lua` is too unless `FACTORIO_AGENT_ALLOW_LIVE_LUA=1`. Snapshot mode doesn't have this problem.

## Configuration

| Variable | Default | |
| --- | --- | --- |
| `FACTORIO_AGENT_MODE` | `snapshot` | `snapshot` or `live` |
| `FACTORIO_EXE` | auto (Steam libraries) | Path to `factorio.exe` |
| `FACTORIO_USER_DATA_DIR` | `%APPDATA%\Factorio` | Where your saves/mods live (read-only) |
| `FACTORIO_AGENT_HOME` | `%LOCALAPPDATA%\factorio-agent` | Private working folder (snapshot copy, logs) |
| `FACTORIO_AGENT_AUTO_REFRESH` | `1` | Reload automatically when a newer save appears |
| `FACTORIO_AGENT_STARTUP_TIMEOUT` | `300` | Seconds to wait for a save to load |
| `FACTORIO_AGENT_DASHBOARD` | `1` | Serve the dashboard alongside the MCP server |
| `FACTORIO_AGENT_DASHBOARD_PORT` | `7323` | Dashboard port |
| `FACTORIO_RCON_HOST` / `_PORT` / `_PASSWORD` | `127.0.0.1` / `27015` / none | Live mode |
| `FACTORIO_AGENT_ALLOW_LIVE_LUA` | `0` | Allow `run_lua` against a live game |

## Development

Node runs the TypeScript sources directly (no compile step for the server).

- `npm test`: unit tests (Node test runner)
- `npm run typecheck`: type-checks the server and the dashboard
- `npm run dev:web`: Vite dev server for the dashboard, proxying `/api` to a running `npm run dashboard`

Layout:

- `src/lua/*.lua`: read-only queries run in the game (`prelude.lua` holds the shared helpers)
- `src/calc.ts`: ratio solver over the prototype data from `lua/game_data.lua`
- `src/backend.ts`: snapshot server lifecycle and live RCON
- `src/service.ts`: game operations shared by the MCP tools and the dashboard API
- `src/mcp.ts`: MCP tool definitions
- `src/dashboard.ts`: dashboard HTTP server and JSON API
- `src/icons.ts`: finds in-game icons in the Factorio install by name
- `src/shared/types.ts`: types shared with the frontend
- `web/`: React dashboard (Vite, Tailwind CSS, visx, lucide)
