-- Raw facts for bottleneck diagnosis: producer groups per surface and recipe, item and fluid flows, and ingredient freshness.
local precision = flow_precision(args.window or "10m")
local surfaces = all_surfaces()
local CRAFTERS = { "assembling-machine", "furnace", "rocket-silo", "mining-drill" }

local groups, order, freshness = {}, {}, {}

local function group_for(key, surface, kind, recipe)
  local group = groups[key]
  if not group then
    group = {
      surface = surface.name, kind = kind, recipe = recipe, count = 0, statuses = {}, missing = {},
      outputs = {}, inputs = {}, setups = {}, networks = {}, positions = {},
      starved_positions = {}, power_positions = {},
    }
    groups[key] = group
    order[#order + 1] = key
  end
  return group
end

-- Adds one machine's rates into a group's totals, keyed by name.
local function add_rates(totals, rates)
  for _, rate in ipairs(rates) do
    local total = totals[rate.name]
    if not total then
      total = { name = rate.name, type = rate.type, per_min = 0 }
      totals[rate.name] = total
    end
    total.per_min = total.per_min + rate.per_min
  end
end

-- Keeps up to 3 positions per list.
local function keep_position(list, entity, surface)
  if #list < 3 then list[#list + 1] = gps(entity.position, surface) end
end

-- Matches the starved statuses of the TypeScript statusCategory, except depleted drills.
local STARVED = {
  item_ingredient_shortage = true, fluid_ingredient_shortage = true, no_ingredients = true,
  no_input_fluid = true, missing_required_fluid = true, waiting_for_source_items = true,
}
local POWER = { no_power = true, low_power = true, no_fuel = true, not_plugged_in_electric_network = true }

local function track(group, entity, surface, status, outputs)
  group.count = group.count + 1
  group.statuses[status] = (group.statuses[status] or 0) + 1
  keep_position(group.positions, entity, surface)
  if STARVED[status] then keep_position(group.starved_positions, entity, surface) end
  if POWER[status] then keep_position(group.power_positions, entity, surface) end
  local modules = modules_of(entity)
  local beacons = beacon_count(entity)
  local setup_key = table.concat({ entity.name, quality_name(entity.quality), modules_key(modules), beacons }, "|")
  local setup = group.setups[setup_key]
  if not setup then
    setup = { count = 0, machine = entity.name, quality = quality_name(entity.quality), modules = modules, beacons = beacons, outputs = {} }
    group.setups[setup_key] = setup
  end
  setup.count = setup.count + 1
  add_rates(setup.outputs, outputs)
  if status == "no_power" or status == "low_power" then
    local network = entity.electric_network_id
    if network then group.networks[network] = true end
  end
end

-- Count-weighted freshness of spoilable stacks, per surface and item.
local function add_freshness(surface, inventory)
  for i = 1, #inventory do
    local stack = inventory[i]
    if stack.valid_for_read and stack.prototype.get_spoil_ticks(stack.quality) > 0 then
      local key = surface.name .. "|" .. stack.name
      local entry = freshness[key]
      if not entry then
        entry = { surface = surface.name, name = stack.name, sum = 0, count = 0 }
        freshness[key] = entry
      end
      entry.sum = entry.sum + (1 - stack.spoil_percent) * stack.count
      entry.count = entry.count + stack.count
    end
  end
end

-- Counts the ingredients a starved machine holds less of than one craft needs.
local function add_missing(group, entity, recipe_name, inventory)
  local held = {}
  if inventory then
    -- Contents cover every quality.
    for _, item in pairs(inventory.get_contents()) do held[item.name] = (held[item.name] or 0) + item.count end
  end
  for _, ingredient in pairs(prototypes.recipe[recipe_name].ingredients) do
    local have
    if ingredient.type == "fluid" then have = entity.get_fluid_count(ingredient.name) else have = held[ingredient.name] or 0 end
    if have < ingredient.amount then group.missing[ingredient.name] = (group.missing[ingredient.name] or 0) + 1 end
  end
end

for _, surface in ipairs(surfaces) do
  for _, entity in pairs(surface.find_entities_filtered { type = CRAFTERS, force = force }) do
    local status = status_of(entity) or "unknown"
    if entity.type == "mining-drill" then
      local rates = drill_rates(entity)
      if rates.resource then
        local group = group_for(surface.name .. "|mining|" .. rates.resource, surface, "mining", rates.resource)
        track(group, entity, surface, status, rates.outputs)
        add_rates(group.outputs, rates.outputs)
      end
    else
      local recipe_name = recipe_of(entity)
      if recipe_name then
        local rates = crafter_rates(entity, recipe_name)
        local group = group_for(surface.name .. "|" .. recipe_name, surface, "crafting", recipe_name)
        track(group, entity, surface, status, rates.outputs)
        add_rates(group.outputs, rates.outputs)
        add_rates(group.inputs, rates.inputs)
        local inventory = entity.get_inventory(defines.inventory.crafter_input)
        if inventory then add_freshness(surface, inventory) end
        if status == "item_ingredient_shortage" or status == "fluid_ingredient_shortage" then
          add_missing(group, entity, recipe_name, inventory)
        end
      end
    end
  end
end

-- Sorted by name so output doesn't vary with pairs() order.
local function rate_list(totals)
  local list = {}
  for _, total in pairs(totals) do
    total.per_min = round(total.per_min, 2)
    list[#list + 1] = total
  end
  table.sort(list, function(left, right) return left.name < right.name end)
  return list
end

local producers = {}
for _, key in ipairs(order) do
  local group = groups[key]
  local best, best_key
  for setup_key, setup in pairs(group.setups) do
    if not best or setup.count > best.count or (setup.count == best.count and setup_key < best_key) then
      best, best_key = setup, setup_key
    end
  end
  local networks = {}
  for network in pairs(group.networks) do networks[#networks + 1] = network end
  table.sort(networks)
  -- Average output of one machine with the best setup.
  local each = {}
  for _, total in pairs(best.outputs) do
    each[#each + 1] = { name = total.name, type = total.type, per_min = round(total.per_min / best.count, 2) }
  end
  table.sort(each, function(left, right) return left.name < right.name end)
  producers[#producers + 1] = {
    surface = group.surface, kind = group.kind, recipe = group.recipe, count = group.count,
    statuses = group.statuses, missing = group.missing,
    outputs = rate_list(group.outputs), inputs = rate_list(group.inputs),
    setup = { machine = best.machine, quality = best.quality, modules = best.modules, beacons = best.beacons, outputs = each },
    networks = networks, positions = group.positions,
    starved_positions = group.starved_positions, power_positions = group.power_positions,
  }
end

local flows = {}
for _, surface in ipairs(surfaces) do
  for _, statistics in ipairs({ force.get_item_production_statistics, force.get_fluid_production_statistics }) do
    local ok, stats = pcall(statistics, surface)
    if ok and stats then
      local names = {}
      for name in pairs(stats.input_counts) do names[name] = true end
      for name in pairs(stats.output_counts) do names[name] = true end
      for name in pairs(names) do
        local produced = stats.get_flow_count { name = name, category = "input", precision_index = precision }
        local consumed = stats.get_flow_count { name = name, category = "output", precision_index = precision }
        if produced >= 0.01 or consumed >= 0.01 then
          flows[#flows + 1] = { surface = surface.name, name = name, produced_per_min = round(produced, 2), consumed_per_min = round(consumed, 2) }
        end
      end
    end
  end
end

table.sort(flows, function(left, right)
  if left.surface ~= right.surface then return left.surface < right.surface end
  return left.name < right.name
end)

local fresh = {}
for _, entry in pairs(freshness) do
  if entry.count > 0 then
    fresh[#fresh + 1] = { surface = entry.surface, name = entry.name, freshness = round(entry.sum / entry.count, 3) }
  end
end

local surface_list = {}
for _, surface in ipairs(surfaces) do surface_list[#surface_list + 1] = surface.name end

out { producers = producers, flows = flows, freshness = fresh, surfaces = surface_list, window = args.window or "10m" }
