-- Electric network summary per surface (electric statistics are joules per tick -> * 60 = watts).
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

local result = {}
for _, s in ipairs(surfaces) do
  local capacity_by_network = {}
  for _, generator in pairs(s.find_entities_filtered { type = GENERATOR_TYPES, force = force }) do
    local id = generator.electric_network_id
    if id then
      local output = max_output(generator)
      -- Solar output scales with the surface (Vulcanus 4x, Fulgora 0.2x, and so on).
      if generator.type == "solar-panel" then output = output * s.solar_power_multiplier end
      capacity_by_network[id] = (capacity_by_network[id] or 0) + output
    end
  end

  local seen = {}
  for _, pole in pairs(s.find_entities_filtered { type = "electric-pole", force = force }) do
    local id = pole.electric_network_id
    if id and not seen[id] then
      seen[id] = { pole = pole, poles = 0 }
    end
    if id then seen[id].poles = seen[id].poles + 1 end
  end
  for id, info in pairs(seen) do
    local stats = info.pole.electric_network_statistics
    local consumption, production, consumers, producers = 0, 0, {}, {}
    for name in pairs(stats.input_counts) do
      local v = watts(stats.get_flow_count { name = name, category = "input", precision_index = P })
      consumption = consumption + v
      if v > 0 then consumers[#consumers + 1] = { name = name, watts = v } end
    end
    for name in pairs(stats.output_counts) do
      local v = watts(stats.get_flow_count { name = name, category = "output", precision_index = P })
      production = production + v
      if v > 0 then producers[#producers + 1] = { name = name, watts = v } end
    end
    local accumulators = s.find_entities_filtered { type = "accumulator", force = force }
    local stored, capacity = 0, 0
    for _, a in pairs(accumulators) do
      if a.electric_network_id == id then
        stored = stored + a.energy
        capacity = capacity + a.electric_buffer_size
      end
    end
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
        satisfaction = consumption > 0 and round(math.min(1, production / consumption), 3) or nil,
        accumulator_charge = capacity > 0 and round(stored / capacity, 3) or nil,
        top_consumers = top_c,
        top_producers = top_p,
      }
    end
  end
end
table.sort(result, function(a, b) return a.consumption_watts > b.consumption_watts end)

out {
  note = "Consumption and production are averages over the chosen window; generators throttle to demand, so production tracks consumption. Capacity is the peak output of every generator on the network (solar at full daylight). Satisfaction < 1 means demand exceeded supply (brownout) unless accumulators are discharging.",
  networks = result,
}
