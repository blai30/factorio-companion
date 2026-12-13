-- Electric network facts per surface (electric statistics are joules per tick -> * 60 = watts).
local surfaces = get_surfaces(args.surface or "*")
local P = defines.flow_precision_index[args.precision or "one_minute"] or defines.flow_precision_index.one_minute

local function watts(joules_per_tick) return joules_per_tick * 60 end

local function fmt(w)
  local units = { "W", "kW", "MW", "GW", "TW" }
  local i = 1
  while math.abs(w) >= 1000 and i < #units do w = w / 1000; i = i + 1 end
  return string.format("%.2f %s", w, units[i])
end

-- Generators only produce what consumers draw, so capacity comes from each generator's prototype max instead.
local GENERATOR_TYPES = { "generator", "burner-generator", "solar-panel", "fusion-generator" }
local max_output_cache = {}
local function max_output(entity)
  local key = entity.name .. "/" .. entity.quality.name
  if not max_output_cache[key] then
    max_output_cache[key] = watts(entity.prototype.get_max_energy_production(entity.quality))
  end
  return max_output_cache[key]
end

-- Electric statistics are keyed by entity name. Accumulators show up as consumers while charging and producers while discharging.
local entity_types = {}
local function entity_type(name)
  if entity_types[name] == nil then
    local prototype = prototypes.entity[name]
    entity_types[name] = prototype and prototype.type or false
  end
  return entity_types[name]
end
local HOUR = defines.flow_precision_index.one_hour

-- Nil where night never comes.
local function daylight(s)
  if s.platform or s.always_day or s.freeze_daytime then return nil end
  return { ticks_per_day = s.ticks_per_day, dusk = s.dusk, evening = s.evening, morning = s.morning, dawn = s.dawn }
end

local result = {}
for _, s in ipairs(surfaces) do
  -- Closed power switches join networks that keep separate ids but share one set of statistics.
  local parent = {}
  local function root(id)
    while parent[id] do id = parent[id] end
    return id
  end
  for _, switch in pairs(s.find_entities_filtered { type = "power-switch", force = force }) do
    if switch.power_switch_state then
      local left = switch.get_wire_connector(defines.wire_connector_id.power_switch_left_copper, false)
      local right = switch.get_wire_connector(defines.wire_connector_id.power_switch_right_copper, false)
      local left_root = left and left.network_id and left.network_id > 0 and root(left.network_id)
      local right_root = right and right.network_id and right.network_id > 0 and root(right.network_id)
      if left_root and right_root and left_root ~= right_root then parent[left_root] = right_root end
    end
  end

  local capacity_by_network, solar_by_network = {}, {}
  for _, generator in pairs(s.find_entities_filtered { type = GENERATOR_TYPES, force = force }) do
    local id = generator.electric_network_id and root(generator.electric_network_id)
    if id then
      local output = max_output(generator)
      -- Solar output scales with the surface (Vulcanus 4x, Fulgora 0.2x, and so on).
      if generator.type == "solar-panel" then
        output = output * s.solar_power_multiplier
        solar_by_network[id] = (solar_by_network[id] or 0) + output
      end
      capacity_by_network[id] = (capacity_by_network[id] or 0) + output
    end
  end

  local storage_by_network = {}
  for _, accumulator in pairs(s.find_entities_filtered { type = "accumulator", force = force }) do
    local id = accumulator.electric_network_id and root(accumulator.electric_network_id)
    if id then
      local storage = storage_by_network[id] or { stored = 0, buffer = 0 }
      storage.stored = storage.stored + accumulator.energy
      storage.buffer = storage.buffer + accumulator.electric_buffer_size
      storage_by_network[id] = storage
    end
  end

  local attractors_by_network = {}
  for _, attractor in pairs(s.find_entities_filtered { type = "lightning-attractor", force = force }) do
    local id = attractor.electric_network_id and root(attractor.electric_network_id)
    if id then attractors_by_network[id] = (attractors_by_network[id] or 0) + 1 end
  end

  local surface_daylight = daylight(s)
  local seen = {}
  for _, pole in pairs(s.find_entities_filtered { type = "electric-pole", force = force }) do
    local id = pole.electric_network_id and root(pole.electric_network_id)
    if id and not seen[id] then
      seen[id] = { pole = pole, poles = 0 }
    end
    if id then seen[id].poles = seen[id].poles + 1 end
  end
  for id, info in pairs(seen) do
    local stats = info.pole.electric_network_statistics
    local consumption, production, accumulator_output, consumers, producers = 0, 0, 0, {}, {}
    local lightning_hour, demand_hour = 0, 0
    for name in pairs(stats.input_counts) do
      -- Charging is stored, not used.
      if entity_type(name) ~= "accumulator" then
        local v = watts(stats.get_flow_count { name = name, category = "input", precision_index = P })
        consumption = consumption + v
        if v > 0 then consumers[#consumers + 1] = { name = name, watts = v } end
        demand_hour = demand_hour + watts(stats.get_flow_count { name = name, category = "input", precision_index = HOUR })
      end
    end
    for name in pairs(stats.output_counts) do
      local v = watts(stats.get_flow_count { name = name, category = "output", precision_index = P })
      production = production + v
      if v > 0 then producers[#producers + 1] = { name = name, watts = v } end
      local kind = entity_type(name)
      if kind == "accumulator" then accumulator_output = accumulator_output + v end
      if kind == "lightning-attractor" then
        lightning_hour = lightning_hour + watts(stats.get_flow_count { name = name, category = "output", precision_index = HOUR })
      end
    end
    local storage = storage_by_network[id] or { stored = 0, buffer = 0 }
    if consumption > 0 or production > 0 or info.poles > 20 then
      table.sort(consumers, function(a, b) return a.watts > b.watts end)
      table.sort(producers, function(a, b) return a.watts > b.watts end)
      local top_c, top_p = {}, {}
      for i = 1, math.min(8, #consumers) do
        top_c[i] = { name = consumers[i].name, watts = round(consumers[i].watts, 0), power = fmt(consumers[i].watts) }
      end
      for i = 1, math.min(8, #producers) do
        top_p[i] = { name = producers[i].name, watts = round(producers[i].watts, 0), power = fmt(producers[i].watts) }
      end
      result[#result + 1] = {
        surface = s.name,
        network_id = id,
        poles = info.poles,
        sample_pole = gps(info.pole.position, s),
        consumption = fmt(consumption),
        production = fmt(production),
        consumption_watts = round(consumption, 0),
        production_watts = round(production, 0),
        capacity = fmt(capacity_by_network[id] or 0),
        capacity_watts = round(capacity_by_network[id] or 0, 0),
        solar_capacity_watts = round(solar_by_network[id] or 0, 0),
        satisfaction = consumption > 0 and round(math.min(1, production / consumption), 3) or nil,
        accumulator_charge = storage.buffer > 0 and round(storage.stored / storage.buffer, 3) or nil,
        accumulator_buffer_joules = round(storage.buffer, 0),
        accumulator_output_watts = round(accumulator_output, 0),
        lightning_attractors = attractors_by_network[id] or 0,
        lightning_hour_watts = round(lightning_hour, 0),
        demand_hour_watts = round(demand_hour, 0),
        daylight = surface_daylight,
        top_consumers = top_c,
        top_producers = top_p,
      }
    end
  end
end

local accumulator_prototype = prototypes.entity["accumulator"]
out {
  networks = result,
  accumulator_unit_joules = accumulator_prototype and accumulator_prototype.electric_energy_source_prototype.buffer_capacity or nil,
}
