# factorio-companion

Windows companion app for Factorio 2.x. It loads a paused copy of a save in a hidden headless Factorio server and answers questions about it through an MCP server and a React dashboard. No mods are used.

This file covers what most tasks need. Go straight to the files a task touches. `README.md` has the full tool list, settings, and a file-by-file layout under Development.

## Hard rules

- Never write to the player's saves, mods, Factorio data folder, Steam files, or Factorio install. Read or copy only.
- Never run `factorio.exe` without `--start-server`. Client mode and the `--dump-*` flags hand off to Steam and can open the real game.
- Port 7323 and `%LOCALAPPDATA%\factorio-companion` belong to the installed app the user plays with. Test on the repo's own instance (port 7324, home `.dev/app`, set in `.env`).
- Two instances with the same home folder stop each other's Factorio server. A second test instance needs its own `FACTORIO_COMPANION_PORT` and `FACTORIO_COMPANION_HOME`.
- Test against the save in `.dev/factorio/saves`, not real saves. Never commit `.env` or anything in `.dev`.

## Commands

Use pnpm. Node 26 runs the TypeScript directly, there is no server build step.

- `pnpm dev`: app at http://127.0.0.1:7324 with dashboard hot reload, restarts on changes in `src` (Lua included)
- `pnpm check`: loads the save, prints a summary, and exits
- `node --test test/trains.test.ts`: one test file
- `pnpm lint && pnpm fmt:check && pnpm typecheck && pnpm test`: run before calling work done (the release workflow runs the same checks)
- `pnpm fmt`: fixes formatting, including markdown

Unit tests never start Factorio. Lua changes need a run against the dev save.

## How a query flows

`src/lua/<name>.lua` -> `src/backend.ts` (RCON) -> `src/<name>.ts` (`build<Name>Report`) -> `src/service.ts` -> `src/mcp.ts` (tools) and `src/dashboard.ts` (JSON API) -> `web/src/views/<Name>View.tsx`

- Lua collects raw data. Rollups, problem detection, and advice go in `src/<name>.ts` as pure functions with unit tests. A few simple queries (machines, circuits, map) return the Lua result as is.
- `GameService` is shared by MCP and the dashboard. `remember()` stores the last result in `latest` and pushes an event that updates open pages.
- `SnapshotBackend` runs queries one at a time and reloads the copy when a newer save appears (unless "Reload when I save" is off).
- `src/shared/types.ts` holds the types used by both the server and the dashboard.

## Adding a feature

Trains is a good example to copy (`trains.lua`, `trains.ts`, `trains.test.ts`, `TrainsView.tsx`).

1. Add the Lua query in `src/lua/`.
2. Add report types to `src/shared/types.ts`, then the builder in `src/<name>.ts` and its test.
3. Add a method and a `Latest` entry in `src/service.ts`.
4. Register the tool in `src/mcp.ts`. Update `INSTRUCTIONS` and the view list in `open_dashboard`.
5. Add the route in `src/dashboard.ts`.
6. Add the `Latest` entry in `web/src/api.ts`, the view, and its `ROUTES` and `RERUN` entries in `web/src/App.tsx`.
7. Update `README.md` (dashboard and tools lists) and the Unreleased section of `CHANGELOG.md`.

## Lua

- `prelude.lua` is prepended to every query. It provides `args`, `out(value)`, `player`, `force`, and shared helpers. Check it before writing a new helper.
- Empty Lua tables arrive as `{}`, not `[]`. Type them as `LuaList<T>` and read them with `asArray()`.
- Queries are read-only. `advance.lua` and belt sampling are the exceptions, they move the shared copy forward in time.
- Flow statistics read by name only count normal quality. Use `flow_ids` and `sum_flow`.
- List surfaces with `all_surfaces()`. It keeps the game's own planet order.

## TypeScript

- Import with the `.ts` extension. Only erasable syntax works (no enums or parameter properties).
- Throw `UserError` for expected failures. MCP returns the message to the agent.
- Runtime dependencies are only the MCP SDK and zod. Dashboard packages go in `devDependencies`.

## Dashboard

- Imports use `@/` for `web/src` and `@shared/` for `src/shared`.
- Reuse `web/src/components.tsx` (`Panel`, `DataTable`, `Stat`, `Icon`, `Gps`, `useQuery`) and `charts.tsx`.
- Show game names with `pretty()`, `prettyNames()`, or `Named`, never raw ids.
- Hover styles apply instantly and only fade on exit: `transition hover:transition-none`.
