-- Snapshot mode only: lets the paused simulation run for N ticks so circuits/machines can be observed over time.
local ticks = math.max(1, math.min(args.ticks or 60, 36000))
-- Optional speed so callers can run short advances faster. Callers set it back to 1.
if args.speed then game.speed = math.max(0.1, math.min(args.speed, 100)) end
game.tick_paused = true
game.ticks_to_run = ticks
out { started_at_tick = game.tick, ticks = ticks }
