-- Lifetime totals from the force's statistics, plus the counters that standing turrets, trains, and recyclers keep. Read-only.
local surfaces = get_surfaces(args.surface or "*")

local function new_totals() return { rows = {}, index = {} } end

-- The row for a name and quality. Normal quality is left out.
local function row_for(totals, name, quality)
  local key = name .. "@" .. quality
  local row = totals.index[key]
  if not row then
    row = { name = name, quality = quality ~= "normal" and quality or nil }
    totals.index[key] = row
    totals.rows[#totals.rows + 1] = row
  end
  return row
end

local function add_counts(totals, quality_counts, field)
  for quality, counts in pairs(quality_counts) do
    for name, count in pairs(counts) do
      local row = row_for(totals, name, quality)
      row[field] = (row[field] or 0) + count
    end
  end
end

local function sum_counts(quality_counts)
  local sum = 0
  for _, counts in pairs(quality_counts) do
    for _, count in pairs(counts) do sum = sum + count end
  end
  return sum
end

-- Adds the prototype type of each row's entity.
local function with_types(totals)
  for _, row in ipairs(totals.rows) do
    local prototype = prototypes.entity[row.name]
    row.type = prototype and prototype.type or nil
  end
  return totals.rows
end

local items, fluids, killed, lost, building = new_totals(), new_totals(), new_totals(), new_totals(), new_totals()
local recyclers = new_totals()
local turrets, pollution, selected = {}, {}, {}
local land_mines = 0

for _, surface in ipairs(surfaces) do
  selected[surface.index] = true
  local item_stats = force.get_item_production_statistics(surface)
  add_counts(items, item_stats.input_quality_counts, "produced")
  add_counts(items, item_stats.output_quality_counts, "used")
  local fluid_stats = force.get_fluid_production_statistics(surface)
  add_counts(fluids, fluid_stats.input_quality_counts, "produced")
  add_counts(fluids, fluid_stats.output_quality_counts, "used")

  local kills = force.get_kill_count_statistics(surface)
  add_counts(killed, kills.input_quality_counts, "count")
  add_counts(lost, kills.output_quality_counts, "count")

  local builds = force.get_entity_build_count_statistics(surface)
  add_counts(building, builds.input_quality_counts, "built")
  add_counts(building, builds.output_quality_counts, "mined")

  for _, turret in pairs(surface.find_entities_filtered {
    type = { "ammo-turret", "electric-turret", "fluid-turret", "artillery-turret", "artillery-wagon" }, force = force,
  }) do
    local quality = quality_name(turret.quality)
    turrets[#turrets + 1] = {
      name = turret.name, quality = quality ~= "normal" and quality or nil, kills = turret.kills,
      damage = round(turret.damage_dealt, 0), gps = gps(turret.position, surface),
    }
  end
  land_mines = land_mines + surface.count_entities_filtered { type = "land-mine", force = force }

  for _, machine in pairs(surface.find_entities_filtered { type = { "furnace", "assembling-machine" }, force = force }) do
    local recipe_name = machine.prototype.crafting_categories.recycling and recipe_of(machine)
    local ingredient = recipe_name and prototypes.recipe[recipe_name].ingredients[1]
    if ingredient then
      -- Quality is left out: a recycler takes any quality and only the current one is known.
      local row = row_for(recyclers, ingredient.name, "normal")
      row.machines = (row.machines or 0) + 1
      row.crafts = (row.crafts or 0) + machine.products_finished
      row.bonus = force.recipes[recipe_name].productivity_bonus > 0
    end
  end

  if surface.pollutant_type then
    local stats = surface.pollution_statistics
    pollution[#pollution + 1] = {
      surface = surface.name, pollutant = surface.pollutant_type.name,
      emitted = sum_counts(stats.input_quality_counts), absorbed = sum_counts(stats.output_quality_counts),
    }
  end
end

local trains = { count = 0, kills = 0 }
for _, train in pairs(game.train_manager.get_trains { force = force }) do
  if selected[train.carriages[1].surface.index] then
    trains.count = trains.count + 1
    trains.kills = trains.kills + train.kill_count
  end
end

-- The game doesn't keep the quality of launched items.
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
  items = items.rows,
  fluids = fluids.rows,
  killed = with_types(killed),
  lost = with_types(lost),
  building = building.rows,
  turrets = turrets,
  land_mines = land_mines,
  trains = trains,
  recyclers = recyclers.rows,
  rockets_launched = force.rockets_launched,
  cargo = cargo,
  notable = notable,
  pollution = pollution,
}
