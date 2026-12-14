-- Raw facts for the quality overview: quality rules, machine groups with their quality chance, per-quality item flows, and quality stock.
local precision = flow_precision(args.window or "10m")
local surfaces = all_surfaces()
local qualities = quality_list()
local CRAFTERS = { "assembling-machine", "furnace", "rocket-silo", "mining-drill" }

local rules = {}
for _, entry in ipairs(qualities) do
  local prototype = prototypes.quality[entry.name]
  rules[#rules + 1] = {
    name = entry.name, level = entry.level, next = prototype.next and prototype.next.name or nil,
    next_probability = prototype.next_probability, chain_probability = prototype.chain_probability,
    unlocked = force.is_quality_unlocked(entry.name),
  }
end

-- Keeps up to 3 distinct positions per list.
local function keep_position(list, entity, surface)
  if #list >= 3 then return end
  local position = gps(entity.position, surface)
  for _, existing in ipairs(list) do
    if existing == position then return end
  end
  list[#list + 1] = position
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

-- Adds to a count keyed by name and quality, keeping up to 3 positions of the entities holding it.
local function add_count(counts, name, quality, count, entity, surface)
  local key = name .. "|" .. quality
  local entry = counts[key]
  if not entry then
    entry = { name = name, quality = quality, count = 0, positions = {} }
    counts[key] = entry
  end
  entry.count = entry.count + count
  keep_position(entry.positions, entity, surface)
end

local quality_modules = {}
-- Whether a module adds quality (quality modules do, speed modules subtract it).
local function adds_quality(name)
  if quality_modules[name] == nil then
    local effects = prototypes.item[name].get_module_effects("normal")
    quality_modules[name] = (effects and effects.quality or 0) > 0
  end
  return quality_modules[name]
end

-- Whether the machine or the recipe blocks quality.
local function blocks_quality(entity, recipe)
  local machine = entity.prototype.allowed_effects
  if machine and not machine.quality then return true end
  local allowed = recipe and recipe.allowed_effects
  return allowed ~= nil and not allowed.quality
end

-- A recipe's ingredients and products per craft, without productivity.
local function recipe_shape(recipe)
  local ingredients, products = {}, {}
  for _, ingredient in ipairs(recipe.ingredients) do
    ingredients[#ingredients + 1] = { name = ingredient.name, type = ingredient.type, amount = ingredient.amount }
  end
  for i, product in ipairs(recipe.products) do
    products[#products + 1] = { name = product.name, type = product.type, amount = recipe.get_product_amount(i, 0) }
  end
  return ingredients, products
end

local groups, order, wasted, wasted_order = {}, {}, {}, {}

local function group_for(surface, kind, recipe_name, tier, recycler)
  local key = table.concat({ surface.name, kind, recipe_name, tier }, "|")
  local group = groups[key]
  if not group then
    local ingredients, products = {}, {}
    if kind == "crafting" then ingredients, products = recipe_shape(prototypes.recipe[recipe_name]) end
    group = {
      surface = surface.name, kind = kind, recipe = recipe_name, tier = tier, recycler = recycler,
      count = 0, statuses = {}, weight = 0, quality_sum = 0, productivity_sum = 0,
      outputs = {}, inputs = {}, ingredients = ingredients, products = products,
      machines = {}, modules = {}, positions = {},
    }
    groups[key] = group
    order[#order + 1] = key
  end
  return group
end

-- Machines holding quality modules on a recipe that blocks quality.
local function track_wasted(surface, entity, recipe_name, modules)
  local count = 0
  for _, module in ipairs(modules) do
    if adds_quality(module.name) then count = count + module.count end
  end
  if count == 0 then return end
  local key = table.concat({ surface.name, entity.name, recipe_name }, "|")
  local entry = wasted[key]
  if not entry then
    entry = { surface = surface.name, machine = entity.name, recipe = recipe_name, count = 0, positions = {} }
    wasted[key] = entry
    wasted_order[#wasted_order + 1] = key
  end
  entry.count = entry.count + 1
  keep_position(entry.positions, entity, surface)
end

for _, surface in ipairs(surfaces) do
  for _, entity in pairs(surface.find_entities_filtered { type = CRAFTERS, force = force }) do
    local recipe_name, tier, rates, kind, weight
    if entity.type == "mining-drill" then
      local drill = drill_rates(entity)
      if drill.resource then recipe_name, tier, rates, kind, weight = drill.resource, "normal", drill, "mining", drill.speed end
    else
      recipe_name, tier = recipe_of(entity)
      if recipe_name then
        rates = crafter_rates(entity, recipe_name)
        kind, weight = "crafting", rates.crafts
      end
    end
    if recipe_name then
      local recipe = kind == "crafting" and prototypes.recipe[recipe_name] or nil
      local categories = entity.prototype.crafting_categories
      local group = group_for(surface, kind, recipe_name, tier, categories ~= nil and categories.recycling == true)
      local status = status_of(entity) or "unknown"
      local modules = modules_of(entity) or {}
      local blocked = blocks_quality(entity, recipe)
      local chance = blocked and 0 or math.max(effects_of(entity).quality or 0, 0)
      if blocked then track_wasted(surface, entity, recipe_name, modules) end
      group.count = group.count + 1
      group.statuses[status] = (group.statuses[status] or 0) + 1
      group.weight = group.weight + weight
      group.quality_sum = group.quality_sum + chance * weight
      group.productivity_sum = group.productivity_sum + (rates.productivity or entity.productivity_bonus or 0) * weight
      add_rates(group.outputs, rates.outputs)
      if rates.inputs then add_rates(group.inputs, rates.inputs) end
      add_count(group.machines, entity.name, quality_name(entity.quality), 1, entity, surface)
      for _, module in ipairs(modules) do
        add_count(group.modules, module.name, module.quality or "normal", module.count, entity, surface)
      end
      keep_position(group.positions, entity, surface)
    end
  end
end

-- Map values as a list sorted by name, then quality, so output doesn't vary with pairs() order.
local function values(map)
  local list = {}
  for _, value in pairs(map) do list[#list + 1] = value end
  table.sort(list, function(left, right)
    if left.name ~= right.name then return left.name < right.name end
    return (left.quality or "") < (right.quality or "")
  end)
  return list
end

local group_list = {}
for _, key in ipairs(order) do
  local group = groups[key]
  local outputs, inputs = values(group.outputs), values(group.inputs)
  for _, rate in ipairs(outputs) do rate.per_min = round(rate.per_min, 2) end
  for _, rate in ipairs(inputs) do rate.per_min = round(rate.per_min, 2) end
  local weight = group.weight > 0 and group.weight or 1
  group_list[#group_list + 1] = {
    surface = group.surface, kind = group.kind, recipe = group.recipe, tier = group.tier, recycler = group.recycler,
    count = group.count, statuses = group.statuses,
    quality = round(group.quality_sum / weight, 4), productivity = round(group.productivity_sum / weight, 4),
    outputs = outputs, inputs = inputs, ingredients = group.ingredients, products = group.products,
    machines = values(group.machines), modules = values(group.modules), positions = group.positions,
  }
end

local flows = {}
for _, surface in ipairs(surfaces) do
  local ok, stats = pcall(force.get_item_production_statistics, surface)
  if ok and stats then
    local names = {}
    for name in pairs(stats.input_counts) do names[name] = true end
    for name in pairs(stats.output_counts) do names[name] = true end
    for name in pairs(names) do
      for _, entry in ipairs(qualities) do
        local id = { name = name, quality = entry.name }
        local produced = stats.get_flow_count { name = id, category = "input", precision_index = precision }
        local consumed = stats.get_flow_count { name = id, category = "output", precision_index = precision }
        local lifetime = entry.name == "normal" and 0 or stats.get_input_count(id)
        if produced >= 0.01 or consumed >= 0.01 or lifetime > 0 then
          flows[#flows + 1] = {
            surface = surface.name, name = name, quality = entry.name,
            produced_per_min = round(produced, 2), consumed_per_min = round(consumed, 2), lifetime = lifetime,
          }
        end
      end
    end
  end
end

-- Uncommon+ only.
local function add_stock(map, surface_name, name, quality, count)
  if quality == "normal" then return end
  local key = surface_name .. "|" .. name .. "|" .. quality
  local entry = map[key]
  if not entry then
    entry = { surface = surface_name, name = name, quality = quality, count = 0 }
    map[key] = entry
  end
  entry.count = entry.count + count
end

local held = {}
for surface_name, networks in pairs(force.logistic_networks) do
  for _, network in pairs(networks) do
    for _, item in pairs(network.get_contents()) do add_stock(held, surface_name, item.name, quality_name(item.quality), item.count) end
  end
end
for _, player in pairs(force.players) do
  local inventory = player.get_main_inventory()
  if inventory then
    for _, item in pairs(inventory.get_contents()) do
      add_stock(held, player.surface.name, item.name, quality_name(item.quality), item.count)
    end
  end
end

-- Placed entities and the modules inside them (machines and beacons).
local placed = {}
for _, surface in ipairs(surfaces) do
  for _, entity in pairs(surface.find_entities_filtered { force = force }) do
    if entity.type ~= "entity-ghost" then
      add_stock(placed, surface.name, entity.name, quality_name(entity.quality), 1)
      local modules = modules_of(entity)
      if modules then
        for _, module in ipairs(modules) do add_stock(placed, surface.name, module.name, module.quality or "normal", module.count) end
      end
    end
  end
end

-- Crafting speed and module effects per quality, for the held items that need them.
local crafting_speeds, module_effects = {}, {}
for _, entry in pairs(held) do
  local entity = prototypes.entity[entry.name]
  if entity and (entity.type == "assembling-machine" or entity.type == "furnace") and not crafting_speeds[entry.name] then
    local speeds = {}
    for _, quality in ipairs(qualities) do speeds[quality.name] = entity.get_crafting_speed(quality.name) end
    crafting_speeds[entry.name] = speeds
  end
  local item = prototypes.item[entry.name]
  if item and item.type == "module" and not module_effects[entry.name] then
    local effects = {}
    for _, quality in ipairs(qualities) do effects[quality.name] = item.get_module_effects(quality.name) end
    module_effects[entry.name] = effects
  end
end

local function stock_list(map)
  local list = {}
  for _, entry in pairs(map) do list[#list + 1] = entry end
  table.sort(list, function(left, right)
    if left.surface ~= right.surface then return left.surface < right.surface end
    if left.name ~= right.name then return left.name < right.name end
    return left.quality < right.quality
  end)
  return list
end

local wasted_list = {}
for _, key in ipairs(wasted_order) do wasted_list[#wasted_list + 1] = wasted[key] end

local surface_list = {}
for _, surface in ipairs(surfaces) do surface_list[#surface_list + 1] = surface.name end

out {
  rules = rules, groups = group_list, flows = flows, held = stock_list(held), placed = stock_list(placed),
  wasted = wasted_list, crafting_speeds = crafting_speeds, module_effects = module_effects,
  surfaces = surface_list, window = args.window or "10m",
}
