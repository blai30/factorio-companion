-- Raw facts for the defense and pollution view: enemies, pollution flows and cloud, turrets and ammo, losses,
-- attack evidence, and emitting machine groups. Planets only (platforms are in platforms.lua).
local WINDOWS = {
  one_hour = defines.flow_precision_index.one_hour,
  ten_hours = defines.flow_precision_index.ten_hours,
  fifty_hours = defines.flow_precision_index.fifty_hours,
}
local TURRET_TYPES = { "ammo-turret", "electric-turret", "fluid-turret", "artillery-turret", "artillery-wagon" }
local AMMO_INVENTORIES = {
  ["ammo-turret"] = defines.inventory.turret_ammo,
  ["artillery-turret"] = defines.inventory.artillery_turret_ammo,
  ["artillery-wagon"] = defines.inventory.artillery_wagon_ammo,
}
local EMITTER_TYPES = { "assembling-machine", "furnace", "rocket-silo", "mining-drill", "lab", "boiler", "agricultural-tower" }
local CRAFTING_TYPES = { ["assembling-machine"] = true, ["furnace"] = true, ["rocket-silo"] = true }
local ENEMY_TYPES = { "unit-spawner", "turret", "unit", "spider-unit", "segmented-unit" }
local ENEMY_KILL_TYPES = { ["unit-spawner"] = true, ["turret"] = true, ["unit"] = true, ["spider-unit"] = true, ["segmented-unit"] = true }
local enemy = game.forces.enemy

-- Totals over each window, one row per name, sorted by name.
local function windowed(stats, category)
  local rows = {}
  local counts = category == "input" and stats.input_counts or stats.output_counts
  for name in pairs(counts) do
    local row = { name = name }
    for label, index in pairs(WINDOWS) do
      row[label] = round(stats.get_flow_count { name = name, category = category, precision_index = index, count = true }, 2)
    end
    rows[#rows + 1] = row
  end
  table.sort(rows, function(left, right) return left.name < right.name end)
  return rows
end

-- Emissions per minute of one machine at full work, before module effects and the recipe multiplier.
local function base_rate(prototype, quality, pollutant)
  local source = prototype.electric_energy_source_prototype or prototype.burner_prototype
    or prototype.heat_energy_source_prototype or prototype.fluid_energy_source_prototype
  local per_joule = source and source.emissions_per_joule and source.emissions_per_joule[pollutant] or 0
  if per_joule == 0 then return 0 end
  return per_joule * (prototype.get_max_energy_usage(quality) or 0) * 3600
end

-- A prototype field, or nil when the prototype doesn't have it (missing keys throw).
local function field(object, key)
  local ok, value = pcall(function() return object[key] end)
  return ok and value or nil
end

-- Attack parameters of a turret or equipment, or of a vehicle's first gun (artillery wagons, spidertrons).
local function attack_of(prototype)
  local attack = field(prototype, "attack_parameters")
  if attack then return attack end
  local guns = field(prototype, "indexed_guns")
  return guns and guns[1] and guns[1].attack_parameters or nil
end

-- Damage effects of a trigger as { amount, type, radius? }. Follows projectiles, beams, streams, and nested results.
-- An area's radius carries down to the effects inside it.
local function collect_damage(trigger, radius, damages, depth)
  for _, item in ipairs(trigger or {}) do
    local area = item.radius or radius
    for _, delivery in ipairs(item.action_delivery or {}) do
      local carrier = delivery.projectile or delivery.beam or delivery.stream
      local prototype = carrier and prototypes.entity[carrier]
      if prototype and depth < 4 then
        collect_damage(field(prototype, "attack_result"), area, damages, depth + 1)
        collect_damage(field(prototype, "final_attack_result"), area, damages, depth + 1)
      end
      for _, effect in ipairs(delivery.target_effects or {}) do
        if effect.type == "damage" then
          damages[#damages + 1] = { amount = effect.damage.amount * (effect.repeat_count or 1), type = effect.damage.type, radius = area }
        elseif effect.action and depth < 4 then
          -- Nested results have no type, only an action.
          collect_damage(effect.action, area, damages, depth + 1)
        end
      end
    end
  end
  return damages
end

-- Damage of an attack (turret or equipment attack parameters).
local function attack_damage(attack)
  local ammo_type = attack and attack.ammo_type
  return collect_damage(ammo_type and ammo_type.action, nil, {}, 0)
end

-- Whether a prototype's surface conditions allow it on a surface.
local function placeable_on(prototype, surface)
  for _, condition in ipairs(prototype.surface_conditions or {}) do
    local value = surface.get_property(condition.property)
    if (condition.min and value < condition.min) or (condition.max and value > condition.max) then return false end
  end
  return true
end

local pollutants = {}
for name in pairs(prototypes.airborne_pollutant) do pollutants[#pollutants + 1] = name end

-- Crafting machines a player can build, with their emissions per pollutant at full work.
local machines = {}
for name, prototype in pairs(prototypes.get_entity_filtered { { filter = "type", type = { "assembling-machine", "furnace" } } }) do
  local items = prototype.items_to_place_this
  if items and #items > 0 and not prototype.hidden then
    local recipe = force.recipes[items[1].name]
    local categories, rates = {}, {}
    for category in pairs(prototype.crafting_categories) do categories[#categories + 1] = category end
    table.sort(categories)
    for _, pollutant in ipairs(pollutants) do rates[pollutant] = round(base_rate(prototype, "normal", pollutant), 4) end
    local receiver = field(prototype, "effect_receiver")
    local base_effect = receiver and field(receiver, "base_effect")
    local productivity = base_effect and field(base_effect, "productivity") or 0
    machines[#machines + 1] = {
      name = name, categories = categories, crafting_speed = prototype.get_crafting_speed("normal"), rates = rates,
      researched = recipe ~= nil and recipe.enabled, productivity = productivity, burner = prototype.burner_prototype ~= nil,
      tile_width = prototype.tile_width, tile_height = prototype.tile_height,
    }
  end
end
table.sort(machines, function(left, right) return left.name < right.name end)

-- The researched efficiency module that cuts consumption the most.
local efficiency
for name, item in pairs(prototypes.get_item_filtered { { filter = "type", type = "module" } }) do
  local recipe = force.recipes[name]
  if item.category == "efficiency" and not item.hidden and recipe and recipe.enabled then
    local consumption = (item.get_module_effects("normal") or {}).consumption or 0
    if consumption < 0 and (not efficiency or consumption < efficiency.consumption) then
      efficiency = { name = name, consumption = consumption }
    end
  end
end

-- Remnants (corpses) of entities a player can build.
local remnant_names = {}
for _, prototype in pairs(prototypes.entity) do
  if prototype.items_to_place_this and prototype.corpses then
    for name in pairs(prototype.corpses) do remnant_names[name] = true end
  end
end
local remnant_list = {}
for name in pairs(remnant_names) do remnant_list[#remnant_list + 1] = name end

-- Emitting machines grouped by entity, quality, recipe, and modules.
local function emitter_groups(surface, pollutant)
  local groups, order = {}, {}
  for _, entity in pairs(surface.find_entities_filtered { type = EMITTER_TYPES, force = force }) do
    local quality = quality_name(entity.quality)
    local base = base_rate(entity.prototype, quality, pollutant)
    if base > 0 then
      local recipe_name = recipe_of(entity)
      local recipe = recipe_name and prototypes.recipe[recipe_name] or nil
      local modules = modules_of(entity) or {}
      local key = table.concat({ entity.name, quality, recipe_name or "", modules_key(modules) }, "|")
      local group = groups[key]
      if not group then
        local machine_allowed = entity.prototype.allowed_effects
        local recipe_allowed = recipe and recipe.allowed_effects
        local categories = {}
        if recipe then
          for _, category in ipairs(recipe.categories) do categories[#categories + 1] = category end
        end
        group = {
          entity = entity.name, quality = quality, recipe = recipe_name, categories = categories, modules = modules,
          count = 0, full_rate = 0, consumption_sum = 0, pollution_sum = 0, free_slots = 0,
          consumption_allowed = not (machine_allowed and machine_allowed.consumption == false)
            and not (recipe_allowed and recipe_allowed.consumption == false),
          crafting_speed = CRAFTING_TYPES[entity.type] and entity.prototype.get_crafting_speed(quality) or 0,
          positions = {},
        }
        groups[key] = group
        order[#order + 1] = key
      end
      local effects = effects_of(entity)
      local consumption, pollution = effects.consumption or 0, effects.pollution or 0
      local multiplier = recipe and recipe.emissions_multiplier or 1
      group.count = group.count + 1
      group.full_rate = group.full_rate + base * math.max(1 + consumption, 0.2) * math.max(1 + pollution, 0.2) * multiplier
      group.consumption_sum = group.consumption_sum + consumption
      group.pollution_sum = group.pollution_sum + pollution
      local ok, inventory = pcall(entity.get_module_inventory)
      if ok and inventory then group.free_slots = group.free_slots + inventory.count_empty_stacks() end
      if #group.positions < 3 then group.positions[#group.positions + 1] = gps(entity.position, surface) end
    end
  end
  local list = {}
  for _, key in ipairs(order) do
    local group = groups[key]
    group.full_rate = round(group.full_rate, 3)
    group.consumption_sum = round(group.consumption_sum, 4)
    group.pollution_sum = round(group.pollution_sum, 4)
    list[#list + 1] = group
  end
  return list
end

-- Our turrets with status and loaded ammo. Records the ammo categories they use.
local function turret_rows(surface, used_categories)
  local rows = {}
  for _, turret in pairs(surface.find_entities_filtered { type = TURRET_TYPES, force = force }) do
    local categories = {}
    local attack = attack_of(turret.prototype)
    for _, category in ipairs(attack and attack.ammo_categories or {}) do
      categories[#categories + 1] = category
      used_categories[category] = true
    end
    local ammo, empty = {}, false
    local index = AMMO_INVENTORIES[turret.type]
    if index then
      local inventory = turret.get_inventory(index)
      empty = inventory == nil or inventory.is_empty()
      if inventory then
        for _, stack in pairs(inventory.get_contents()) do
          ammo[#ammo + 1] = { name = stack.name, quality = quality_name(stack.quality), count = stack.count }
        end
      end
    end
    local artillery = turret.type == "artillery-turret" or turret.type == "artillery-wagon"
    rows[#rows + 1] = {
      name = turret.name, type = turret.type, x = round(turret.position.x, 1), y = round(turret.position.y, 1),
      status = status_of(turret) or "unknown", categories = categories, ammo = ammo, empty = empty,
      range = artillery and attack and attack.range or nil,
    }
  end
  return rows
end

-- Ammo items in the categories our turrets and spidertrons use: damage, cooldown, and whether the force can craft them.
local function ammo_rows(used_categories)
  local rows = {}
  for name, item in pairs(prototypes.get_item_filtered { { filter = "type", type = "ammo" } }) do
    local category = item.ammo_category.name
    if used_categories[category] and not item.hidden then
      local recipe = force.recipes[name]
      local ok, ammo_type = pcall(item.get_ammo_type, "turret")
      if not ok then ammo_type = nil end
      rows[#rows + 1] = {
        name = name, category = category, enabled = recipe ~= nil and recipe.enabled,
        cooldown = ammo_type and ammo_type.cooldown_modifier or 1,
        damages = collect_damage(ammo_type and ammo_type.action, nil, {}, 0),
      }
    end
  end
  table.sort(rows, function(left, right) return left.name < right.name end)
  return rows
end

-- Enemy units alive on a surface by name, with max health and resistances.
local function unit_rows(surface)
  local counts = {}
  for _, unit in pairs(surface.find_entities_filtered { type = { "unit", "spider-unit", "segmented-unit" }, force = enemy }) do
    counts[unit.name] = (counts[unit.name] or 0) + 1
  end
  local rows = {}
  for name, count in pairs(counts) do
    local prototype = prototypes.entity[name]
    local resistances = {}
    for damage_type, resistance in pairs(prototype.resistances or {}) do
      resistances[#resistances + 1] = { type = damage_type, decrease = resistance.decrease, percent = round(resistance.percent, 4) }
    end
    table.sort(resistances, function(left, right) return left.type < right.type end)
    rows[#rows + 1] = { name = name, count = count, health = prototype.get_max_health(), resistances = resistances }
  end
  table.sort(rows, function(left, right) return left.name < right.name end)
  return rows
end

-- Our spidertrons: ammo, auto-targeting, and active defense equipment. Records ammo categories and equipment damage.
local function spidertron_rows(surface, used_categories, equipment_damage)
  local rows = {}
  for _, spider in pairs(surface.find_entities_filtered { type = "spider-vehicle", force = force }) do
    local categories = {}
    local attack = attack_of(spider.prototype)
    for _, category in ipairs(attack and attack.ammo_categories or {}) do
      categories[#categories + 1] = category
      used_categories[category] = true
    end
    local ammo = {}
    local inventory = spider.get_inventory(defines.inventory.spider_ammo)
    if inventory then
      for _, stack in pairs(inventory.get_contents()) do
        ammo[#ammo + 1] = { name = stack.name, quality = quality_name(stack.quality), count = stack.count }
      end
    end
    local counts = {}
    if spider.grid then
      for _, equipment in pairs(spider.grid.equipment) do
        local prototype = equipment.prototype
        if prototype.type == "active-defense-equipment" then
          counts[equipment.name] = (counts[equipment.name] or 0) + 1
          if not equipment_damage[equipment.name] then equipment_damage[equipment.name] = attack_damage(field(prototype, "attack_parameters")) end
        end
      end
    end
    local equipment = {}
    for name, count in pairs(counts) do equipment[#equipment + 1] = { name = name, count = count } end
    table.sort(equipment, function(left, right) return left.name < right.name end)
    local targeting = spider.vehicle_automatic_targeting_parameters
    rows[#rows + 1] = {
      name = spider.name, x = round(spider.position.x, 1), y = round(spider.position.y, 1), categories = categories,
      ammo = ammo, auto_target = targeting ~= nil and targeting.auto_target_without_gunner == true, equipment = equipment,
    }
  end
  return rows
end

local mine_names = {}
for name in pairs(prototypes.get_entity_filtered { { filter = "type", type = "land-mine" } }) do mine_names[#mine_names + 1] = name end
table.sort(mine_names)

-- Remnants of our buildings, ghosts, and damaged buildings.
local function evidence_rows(surface)
  local rows = {}
  local function add(kind, name, position)
    rows[#rows + 1] = { kind = kind, name = name, x = round(position.x, 1), y = round(position.y, 1) }
  end
  if #remnant_list > 0 then
    for _, remnant in pairs(surface.find_entities_filtered { type = "corpse", name = remnant_list }) do
      add("remnant", remnant.name, remnant.position)
    end
  end
  for _, ghost in pairs(surface.find_entities_filtered { type = "entity-ghost", force = force }) do
    add("ghost", ghost.ghost_name, ghost.position)
  end
  for _, entity in pairs(surface.find_entities_filtered { force = force }) do
    if entity.is_entity_with_health and entity.health < entity.max_health then add("damaged", entity.name, entity.position) end
  end
  return rows
end

local function surface_row(surface)
  local pollutant = surface.pollutant_type and surface.pollutant_type.name or nil
  local enemies, armed = {}, false
  for _, enemy_type in ipairs(ENEMY_TYPES) do
    enemies[enemy_type] = surface.count_entities_filtered { type = enemy_type, force = enemy }
    if enemies[enemy_type] > 0 then armed = true end
  end
  local spawners = {}
  for _, spawner in pairs(surface.find_entities_filtered { type = "unit-spawner", force = enemy }) do
    spawners[#spawners + 1] = {
      x = round(spawner.position.x, 0), y = round(spawner.position.y, 0), in_cloud = surface.get_pollution(spawner.position) > 0,
    }
  end
  local row = {
    name = surface.name, pollutant = pollutant, evolution = round(enemy.get_evolution_factor(surface), 4),
    enemies = enemies, spawners = spawners, emitted = {}, absorbed = {}, chunks = {}, turrets = {}, ammo = {},
    losses = {}, kills = { one_hour = 0, ten_hours = 0, fifty_hours = 0 }, evidence = {}, groups = {}, placeable = {},
    units = {}, spidertrons = {}, ammo_damage = {}, turret_attack = {}, turret_damage = {}, equipment_damage = {}, mines = 0,
  }
  if pollutant then
    local ok, stats = pcall(game.get_pollution_statistics, surface)
    if ok and stats then
      row.emitted = windowed(stats, "input")
      row.absorbed = windowed(stats, "output")
      for _, absorber in ipairs(row.absorbed) do
        local prototype = prototypes.entity[absorber.name]
        absorber.type = prototype and prototype.type or ""
      end
    end
    for chunk in surface.get_chunks() do
      local value = surface.get_pollution { chunk.x * 32 + 16, chunk.y * 32 + 16 }
      if value > 0 then row.chunks[#row.chunks + 1] = { x = chunk.x, y = chunk.y, value = round(value, 1) } end
    end
    row.groups = emitter_groups(surface, pollutant)
    for _, machine in ipairs(machines) do
      if placeable_on(prototypes.entity[machine.name], surface) then row.placeable[#row.placeable + 1] = machine.name end
    end
  end
  if armed then
    local used_categories = {}
    row.turrets = turret_rows(surface, used_categories)
    row.spidertrons = spidertron_rows(surface, used_categories, row.equipment_damage)
    row.ammo = ammo_rows(used_categories)
    row.units = unit_rows(surface)
    for category in pairs(used_categories) do
      row.ammo_damage[category] = round(force.get_ammo_damage_modifier(category), 4)
    end
    for _, turret in ipairs(row.turrets) do
      if turret.type ~= "artillery-wagon" and row.turret_attack[turret.name] == nil then
        row.turret_attack[turret.name] = round(force.get_turret_attack_modifier(turret.name), 4)
        if turret.type == "electric-turret" or turret.type == "fluid-turret" then
          row.turret_damage[turret.name] = attack_damage(attack_of(prototypes.entity[turret.name]))
        end
      end
    end
    row.mines = surface.count_entities_filtered { type = "land-mine", force = force }
    row.losses = windowed(enemy.get_kill_count_statistics(surface), "input")
    for _, loss in ipairs(row.losses) do
      local prototype = prototypes.entity[loss.name]
      loss.buildable = prototype ~= nil and prototype.items_to_place_this ~= nil
    end
    for _, kill in ipairs(windowed(force.get_kill_count_statistics(surface), "input")) do
      local prototype = prototypes.entity[kill.name]
      if prototype and ENEMY_KILL_TYPES[prototype.type] then
        for label in pairs(WINDOWS) do row.kills[label] = row.kills[label] + kill[label] end
      end
    end
    row.evidence = evidence_rows(surface)
  end
  return row
end

local names, rows = {}, {}
for _, surface in ipairs(all_surfaces()) do
  if not surface.platform then
    names[#names + 1] = surface.name
    if not args.surface or args.surface == surface.name then rows[#rows + 1] = surface_row(surface) end
  end
end

out {
  ticks = game.tick,
  surfaces = rows, names = names, unknown = args.surface ~= nil and #rows == 0,
  pollution_enabled = game.map_settings.pollution.enabled,
  expansion_enabled = game.map_settings.enemy_expansion.enabled,
  efficiency = efficiency, machines = machines,
  artillery_range_modifier = force.artillery_range_modifier, mine_names = mine_names,
}
