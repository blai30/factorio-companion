-- Snapshot mode only: lets the paused simulation run for N ticks so circuits/machines can be observed over time.
local ticks = math.max(1, math.min(args.ticks or 60, 36000))
game.tick_paused = true
game.ticks_to_run = ticks
out { started_at_tick = game.tick, ticks = ticks }
