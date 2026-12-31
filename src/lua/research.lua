-- Research queue, labs, and science pack flows for the research planner (items per minute over the window).
local precision = flow_precision(args.window or "10m")

local function tech_info(tech, current)
  local ingredients = {}
  for _, ingredient in pairs(tech.research_unit_ingredients) do
    ingredients[#ingredients + 1] = { name = ingredient.name, amount = ingredient.amount }
  end
  return {
    name = tech.name,
    level = tech.level,
    units = tech.research_unit_count,
    unit_ticks = tech.research_unit_energy,
    ingredients = ingredients,
    progress = current and round(force.research_progress or 0, 4) or nil,
  }
end

-- The queue starts with the current research. Without a queue, only the current research is known.
local source = force.research_queue or {}
if #source == 0 and force.current_research then source = { force.current_research } end
local queue = {}
for i, tech in ipairs(source) do
  local current = i == 1 and force.current_research ~= nil and tech.name == force.current_research.name
  queue[#queue + 1] = tech_info(tech, current)
end

local current_packs = {}
if queue[1] and queue[1].progress then
  for _, ingredient in ipairs(queue[1].ingredients) do current_packs[#current_packs + 1] = ingredient.name end
end

-- Count-weighted freshness of spoilable packs in lab inputs.
local fresh = {}
local function add_freshness(inventory)
  for i = 1, #inventory do
    local stack = inventory[i]
    if stack.valid_for_read and stack.prototype.get_spoil_ticks(stack.quality) > 0 then
      local entry = fresh[stack.name] or { sum = 0, count = 0 }
      entry.sum = entry.sum + (1 - stack.spoil_percent) * stack.count
      entry.count = entry.count + stack.count
      fresh[stack.name] = entry
    end
  end
end

local groups = {}
for _, surface in pairs(game.surfaces) do
  for _, lab in pairs(surface.find_entities_filtered { type = "lab", force = force }) do
    local key = lab.name .. "/" .. lab.quality.name
    local group = groups[key]
    if not group then
      local prototype = lab.prototype
      group = {
        name = lab.name,
        quality = lab.quality.name,
        count = 0,
        statuses = {},
        base_speed = prototype.get_researching_speed(lab.quality),
        module_speed = 0,
        module_productivity = 0,
        inputs = prototype.lab_inputs,
        drain = (prototype.science_pack_drain_rate_percent or 100) / 100,
        missing = {},
      }
      groups[key] = group
    end
    local accepts_current = true
    local inputs = {}
    for _, input in pairs(group.inputs) do inputs[input] = true end
    for _, pack in ipairs(current_packs) do
      if not inputs[pack] then accepts_current = false end
    end
    group.count = group.count + 1
    local status = status_of(lab) or "unknown"
    group.statuses[status] = (group.statuses[status] or 0) + 1
    local effects = effects_of(lab)
    group.module_speed = group.module_speed + (effects.speed or 0)
    group.module_productivity = group.module_productivity + (effects.productivity or 0)
    local inventory = lab.get_inventory(defines.inventory.lab_input)
    if inventory then
      add_freshness(inventory)
      if status == "missing_science_packs" and accepts_current then
        -- Contents cover every quality, unlike get_item_count.
        local held = {}
        for _, stack in pairs(inventory.get_contents()) do held[stack.name] = true end
        for _, pack in ipairs(current_packs) do
          if not held[pack] then group.missing[pack] = (group.missing[pack] or 0) + 1 end
        end
      end
    end
  end
end

local labs = {}
for _, group in pairs(groups) do
  group.module_speed = round(group.module_speed / group.count, 4)
  group.module_productivity = round(group.module_productivity / group.count, 4)
  labs[#labs + 1] = group
end

local flows = {}
for _, tech in ipairs(queue) do
  for _, ingredient in ipairs(tech.ingredients) do
    flows[ingredient.name] = flows[ingredient.name] or { name = ingredient.name, produced_per_min = 0, consumed_per_min = 0 }
  end
end
-- The game counts research output, with lab productivity, as production of a hidden "science" item.
local science_per_min = 0
for _, surface in pairs(game.surfaces) do
  local ok, stats = pcall(force.get_item_production_statistics, surface)
  if ok and stats then
    science_per_min = science_per_min + stats.get_flow_count { name = "science", category = "input", precision_index = precision }
    for name, pack in pairs(flows) do
      pack.produced_per_min = pack.produced_per_min + stats.get_flow_count { name = name, category = "input", precision_index = precision }
      pack.consumed_per_min = pack.consumed_per_min + stats.get_flow_count { name = name, category = "output", precision_index = precision }
    end
  end
end

-- Theoretical capacity and statuses of every crafting machine making a pack, to tell backed-up lines from short ones.
local producers = {}
for name in pairs(flows) do producers[name] = { capacity = 0, statuses = {} } end
for _, surface in pairs(game.surfaces) do
  for _, entity in pairs(surface.find_entities_filtered { type = { "assembling-machine", "furnace", "rocket-silo" }, force = force }) do
    local recipe_name = recipe_of(entity)
    if recipe_name then
      local makes = false
      for _, product in pairs(prototypes.recipe[recipe_name].products) do
        if producers[product.name] then makes = true end
      end
      if makes then
        local status = status_of(entity) or "unknown"
        for _, output in ipairs(crafter_rates(entity, recipe_name).outputs) do
          local producer = producers[output.name]
          if producer then
            producer.capacity = producer.capacity + output.per_min
            producer.statuses[status] = (producer.statuses[status] or 0) + 1
          end
        end
      end
    end
  end
end

local packs = {}
for _, pack in pairs(flows) do
  pack.produced_per_min = round(pack.produced_per_min, 2)
  pack.consumed_per_min = round(pack.consumed_per_min, 2)
  pack.capacity_per_min = round(producers[pack.name].capacity, 2)
  pack.statuses = producers[pack.name].statuses
  local entry = fresh[pack.name]
  if entry and entry.count > 0 then pack.freshness = round(entry.sum / entry.count, 3) end
  packs[#packs + 1] = pack
end

out {
  queue = queue,
  labs = labs,
  packs = packs,
  science_per_min = round(science_per_min, 2),
  speed_bonus = round(force.laboratory_speed_modifier, 4),
  productivity_bonus = round(force.laboratory_productivity_bonus, 4),
  window = args.window or "10m",
}
