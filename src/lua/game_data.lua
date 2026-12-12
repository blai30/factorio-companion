-- Exports the prototype data the ratio calculator needs, plus the force's unlock/research state.
local recipes = {}
for name, r in pairs(prototypes.recipe) do
  local fr = force.recipes[name]
  local products = {}
  for i, p in ipairs(r.products) do
    products[i] = {
      name = p.name, type = p.type,
      amount = p.amount, amount_min = p.amount_min, amount_max = p.amount_max,
      probability = p.probability, extra_count_fraction = p.extra_count_fraction,
      ignored_by_productivity = p.ignored_by_productivity,
      -- Average amount at 0 productivity, as computed by the game itself.
      base_average = r.get_product_amount(i, 0),
    }
  end
  local ingredients = {}
  for i, ing in ipairs(r.ingredients) do
    ingredients[i] = { name = ing.name, type = ing.type, amount = ing.amount }
  end
  recipes[name] = {
    energy = r.energy,
    categories = r.categories,
    ingredients = ingredients,
    products = products,
    main_product = r.main_product and r.main_product.name or nil,
    maximum_productivity = r.maximum_productivity,
    allowed_effects = r.allowed_effects,
    hidden = r.hidden or nil,
    enabled = fr and fr.enabled or false,
    research_productivity = fr and fr.productivity_bonus or 0,
    surface_conditions = r.surface_conditions,
  }
end

local function effect_receiver(p)
  local er = p.effect_receiver
  if not er then return nil end
  return { base_effect = er.base_effect, uses_module_effects = er.uses_module_effects, uses_beacon_effects = er.uses_beacon_effects, uses_surface_effects = er.uses_surface_effects }
end

local qualities = quality_list()

-- An entity/item counts as unlocked if the recipe producing its item is enabled for the force.
local function unlocked(p)
  local item = p.name
  if p.object_name == "LuaEntityPrototype" then
    local items = p.items_to_place_this
    item = items and items[1] and items[1].name or p.name
  end
  local r = force.recipes[item]
  return r ~= nil and r.enabled
end

local machines = {}
for name, p in pairs(prototypes.get_entity_filtered { { filter = "crafting-machine" } }) do
  if not p.hidden then
    local speeds = {}
    for _, q in ipairs(qualities) do speeds[q.name] = p.get_crafting_speed(q.name) end
    machines[name] = {
      type = p.type,
      categories = p.crafting_categories,
      crafting_speed = speeds,
      module_slots = p.module_inventory_size or 0,
      allowed_effects = p.allowed_effects,
      effect_receiver = effect_receiver(p),
      energy_usage_watts = p.get_max_energy_usage() * 60,
      surface_conditions = p.surface_conditions,
      unlocked = unlocked(p),
    }
  end
end

local drills = {}
for name, p in pairs(prototypes.get_entity_filtered { { filter = "type", type = "mining-drill" } }) do
  if not p.hidden then
    drills[name] = {
      mining_speed = p.mining_speed,
      resource_categories = p.resource_categories,
      module_slots = p.module_inventory_size or 0,
      effect_receiver = effect_receiver(p),
      unlocked = unlocked(p),
    }
  end
end

local resources = {}
for name, p in pairs(prototypes.get_entity_filtered { { filter = "type", type = "resource" } }) do
  local mp = p.mineable_properties
  if mp and mp.products then
    local products = {}
    for _, pr in ipairs(mp.products) do
      products[#products + 1] = { name = pr.name, type = pr.type, amount = pr.amount or ((pr.amount_min or 0) + (pr.amount_max or 0)) / 2, probability = pr.probability }
    end
    resources[name] = { category = p.resource_category, mining_time = mp.mining_time, products = products, required_fluid = mp.required_fluid, fluid_amount = mp.fluid_amount, infinite = p.infinite_resource or nil }
  end
end

local modules = {}
for name, p in pairs(prototypes.get_item_filtered { { filter = "type", type = "module" } }) do
  if not p.hidden then
    local by_quality = {}
    for _, q in ipairs(qualities) do by_quality[q.name] = p.get_module_effects(q.name) end
    modules[name] = { category = p.category, tier = p.tier, effects = by_quality, unlocked = unlocked(p) }
  end
end

local beacons = {}
for name, p in pairs(prototypes.get_entity_filtered { { filter = "type", type = "beacon" } }) do
  if not p.hidden then
    beacons[name] = {
      distribution_effectivity = p.distribution_effectivity,
      effectivity_bonus_per_quality_level = p.distribution_effectivity_bonus_per_quality_level,
      module_slots = p.module_inventory_size or 0,
      profile = p.profile,
      allowed_effects = p.allowed_effects,
      unlocked = unlocked(p),
    }
  end
end

local planets = {}
for name, s in pairs(game.surfaces) do
  if s.planet then
    local props = {}
    for prop in pairs(prototypes.surface_property) do props[prop] = s.get_property(prop) end
    planets[name] = props
  end
end

out {
  qualities = qualities,
  recipes = recipes,
  machines = machines,
  drills = drills,
  resources = resources,
  modules = modules,
  beacons = beacons,
  planets = planets,
  mining_productivity = force.mining_drill_productivity_bonus,
}
