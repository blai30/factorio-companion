-- Trains and train stops: states, destinations, station limits, schedules, and cargo.
-- Raw data only. src/trains.ts rolls up stations, flags problems, and builds the report.

local state_names = {}
for name, value in pairs(defines.train_state) do state_names[value] = name end

local surface_name
if args.surface and args.surface ~= "" and args.surface ~= "*" and args.surface ~= "all" then
  surface_name = get_surface(args.surface).name
end

local manager = game.train_manager

local stop_entities = {}
for _, stop in pairs(manager.get_train_stops { force = force }) do
  if not surface_name or stop.surface.name == surface_name then stop_entities[#stop_entities + 1] = stop end
end

local station
if args.station and args.station ~= "" then
  local seen, candidates = {}, {}
  for _, stop in ipairs(stop_entities) do
    if not seen[stop.backer_name] then
      seen[stop.backer_name] = true
      candidates[#candidates + 1] = { name = stop.backer_name }
    end
  end
  station = pick_by_name(candidates, args.station, "train station").name
end

local train_id = tonumber(args.train)

local stops = {}
for _, stop in ipairs(stop_entities) do
  local entry = {
    name = stop.backer_name,
    surface = stop.surface.name,
    position = gps(stop.position, stop.surface),
    limit = stop.trains_limit,
    count = stop.trains_count,
    priority = stop.train_stop_priority,
    status = status_of(stop) or "unknown",
  }
  if stop.backer_name == station then
    local serving = {}
    for _, train in pairs(stop.get_train_stop_trains()) do serving[#serving + 1] = train.id end
    entry.serving = serving
  end
  stops[#stops + 1] = entry
end

local function cargo_of(train)
  local cargo = {}
  for _, item in pairs(train.get_contents()) do
    local entry = { name = item.name, count = item.count }
    if quality_name(item.quality) ~= "normal" then entry.quality = quality_name(item.quality) end
    cargo[#cargo + 1] = entry
  end
  for name, amount in pairs(train.get_fluid_contents()) do
    cargo[#cargo + 1] = { name = name, count = round(amount, 0) }
  end
  table.sort(cargo, function(left, right) return left.count > right.count end)
  return cargo
end

local trains, found = {}, false
for _, train in pairs(manager.get_trains { force = force }) do
  local front = train.front_stock
  if front and (not surface_name or front.surface.name == surface_name) then
    local entry = {
      id = train.id,
      state = state_names[train.state] or tostring(train.state),
      surface = front.surface.name,
      position = gps(front.position, front.surface),
      speed = train.speed,
      station = train.station and train.station.backer_name or nil,
      destination = train.path_end_stop and train.path_end_stop.backer_name or nil,
      signal = train.state == defines.train_state.wait_signal and train.signal and gps(train.signal.position, front.surface) or nil,
    }
    if train.id == train_id then
      found = true
      local ok, schedule = pcall(train.get_schedule)
      entry.stops, entry.interrupts = schedule_stops(ok and schedule or nil)
      entry.group = train.group ~= "" and train.group or nil
      entry.locomotives = #train.locomotives.front_movers + #train.locomotives.back_movers
      entry.cargo_wagons = #train.cargo_wagons
      entry.fluid_wagons = #train.fluid_wagons
      entry.weight = train.weight
      entry.cargo = cargo_of(train)
      local path = train.path
      if path then entry.path = { traveled = round(path.travelled_distance, 0), total = round(path.total_distance, 0) } end
    end
    trains[#trains + 1] = entry
  end
end
if train_id and not found then error("No train with id " .. train_id .. ".") end
table.sort(trains, function(left, right) return left.id < right.id end)

out {
  trains = trains,
  stops = stops,
  station = station,
  train = train_id,
  note = (#trains == 0 and #stops == 0) and "No trains yet." or nil,
}
