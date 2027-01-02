-- Lifetime totals from the force's statistics, plus the kill counters that standing turrets and trains keep. Read-only.
local surfaces = get_surfaces(args.surface or "*")

local entity_counts = { killed = {}, lost = {}, built = {}, mined = {} }
local flows = {}

-- Adds counts of every quality into `totals`, keyed by name.
local function add_counts(totals, quality_counts)
  for _, counts in pairs(quality_counts) do
    for name, count in pairs(counts) do totals[name] = (totals[name] or 0) + count end
  end
end

local function add_flows(kind, stats)
  for key, quality_counts in pairs { produced = stats.input_quality_counts, used = stats.output_quality_counts } do
    for _, counts in pairs(quality_counts) do
      for name, count in pairs(counts) do
        local id = kind .. ":" .. name
        flows[id] = flows[id] or { name = name, kind = kind, produced = 0, used = 0 }
        flows[id][key] = flows[id][key] + count
      end
    end
  end
end

local function count_rows(totals)
  local rows = {}
  for name, count in pairs(totals) do
    local prototype = prototypes.entity[name]
    rows[#rows + 1] = { name = name, type = prototype and prototype.type or nil, count = count }
  end
  return rows
end

local turrets, pollution, selected = {}, {}, {}
for _, surface in ipairs(surfaces) do
  selected[surface.index] = true
  add_flows("item", force.get_item_production_statistics(surface))
  add_flows("fluid", force.get_fluid_production_statistics(surface))

  local kills = force.get_kill_count_statistics(surface)
  add_counts(entity_counts.killed, kills.input_quality_counts)
  add_counts(entity_counts.lost, kills.output_quality_counts)

  local builds = force.get_entity_build_count_statistics(surface)
  add_counts(entity_counts.built, builds.input_quality_counts)
  add_counts(entity_counts.mined, builds.output_quality_counts)

  for _, turret in pairs(surface.find_entities_filtered {
    type = { "ammo-turret", "electric-turret", "fluid-turret", "artillery-turret", "artillery-wagon" }, force = force,
  }) do
    turrets[#turrets + 1] = {
      name = turret.name, kills = turret.kills, damage = round(turret.damage_dealt, 0),
      gps = gps(turret.position, surface),
    }
  end

  if surface.pollutant_type then
    local emitted, absorbed = {}, {}
    add_counts(emitted, surface.pollution_statistics.input_quality_counts)
    add_counts(absorbed, surface.pollution_statistics.output_quality_counts)
    local row = { surface = surface.name, pollutant = surface.pollutant_type.name, emitted = 0, absorbed = 0 }
    for _, count in pairs(emitted) do row.emitted = row.emitted + count end
    for _, count in pairs(absorbed) do row.absorbed = row.absorbed + count end
    pollution[#pollution + 1] = row
  end
end

local trains = { count = 0, kills = 0 }
for _, train in pairs(game.train_manager.get_trains { force = force }) do
  if selected[train.carriages[1].surface.index] then
    trains.count = trains.count + 1
    trains.kills = trains.kills + train.kill_count
  end
end

local flow_rows = {}
for _, row in pairs(flows) do flow_rows[#flow_rows + 1] = row end

local cargo = {}
for name, count in pairs(force.items_launched) do cargo[#cargo + 1] = { name = name, count = count } end

-- Kept even at zero, as long as the game has the item.
local notable = {}
for _, name in ipairs {
  "atomic-bomb", "artillery-shell", "railgun-ammo", "grenade", "cluster-grenade", "poison-capsule", "cliff-explosives",
  "capture-robot-rocket", "raw-fish", "biter-egg", "pentapod-egg",
} do
  if prototypes.item[name] then notable[#notable + 1] = name end
end

out {
  tick = game.tick,
  flows = flow_rows,
  killed = count_rows(entity_counts.killed),
  lost = count_rows(entity_counts.lost),
  built = count_rows(entity_counts.built),
  mined = count_rows(entity_counts.mined),
  turrets = turrets,
  trains = trains,
  rockets_launched = force.rockets_launched,
  cargo = cargo,
  notable = notable,
  pollution = pollution,
}
