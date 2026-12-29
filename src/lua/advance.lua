-- Snapshot mode only: lets the paused simulation run for N ticks so circuits/machines can be observed over time.
local ticks = math.max(1, math.min(args.ticks or 60, 36000))
-- As fast as the machine allows. The caller sets it back to 1 when the ticks have run.
game.speed = 100
game.tick_paused = true
game.ticks_to_run = ticks
out { started_at_tick = game.tick, ticks = ticks }
