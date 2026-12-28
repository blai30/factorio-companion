local args = helpers.json_to_table(__ARGS__) or {}

local plain

local function out(value)
  if type(value) == "table" then
    rcon.print(helpers.table_to_json(plain(value)))
  else
    rcon.print(helpers.table_to_json({ value = plain(value) }))
  end
end

local function pick_player()
  if args.player then
    local p = game.get_player(args.player)
    if p then return p end
  end
  local best
  for _, p in pairs(game.players) do
    if p.connected then return p end
    if not best or p.last_online > best.last_online then best = p end
  end
  return best
end

local player = pick_player()
local force = (player and player.force) or game.forces.player

-- Sort key matching the game's lists: planets by prototype `order`, then platforms by raw name
-- (Remote View order), then any other surfaces in creation order.
local function surface_key(s)
  if s.planet then return 1, s.planet.prototype.order end
  if s.platform then return 2, s.platform.name end
  return 3, ""
end

local function all_surfaces()
  local list = {}
  for _, s in pairs(game.surfaces) do list[#list + 1] = s end
  table.sort(list, function(a, b)
    local a_rank, a_key = surface_key(a)
    local b_rank, b_key = surface_key(b)
    if a_rank ~= b_rank then return a_rank < b_rank end
    if a_key ~= b_key then return a_key < b_key end
    return a.index < b.index
  end)
  return list
end

local function surface_names()
  local names = {}
  for _, s in ipairs(all_surfaces()) do
    local label = s.name
    if s.platform then label = label .. " (platform '" .. s.platform.name .. "')" end
    names[#names + 1] = label
  end
  return table.concat(names, ", ")
end

local function get_surface(name)
  if name and name ~= "" then
    local s = game.surfaces[name]
    if s then return s end
    for _, surf in pairs(game.surfaces) do
      if surf.platform and surf.platform.name == name then return surf end
    end
    error("Unknown surface '" .. name .. "'. Known surfaces: " .. surface_names())
  end
  if player and player.surface then return player.surface end
  return game.surfaces.nauvis
end

local function get_surfaces(name)
  if name == "*" or name == "all" then return all_surfaces() end
  return { get_surface(name) }
end

local function round(x, digits)
  if type(x) ~= "number" then return x end
  local m = 10 ^ (digits or 3)
  return math.floor(x * m + 0.5) / m
end

local function pos(p)
  return { x = round(p.x, 1), y = round(p.y, 1) }
end

local function gps(position, surface)
  return string.format("[gps=%s,%s,%s]", round(position.x, 1), round(position.y, 1), surface.name)
end

local function quality_name(q)
  if not q then return "normal" end
  if type(q) == "string" then return q end
  return q.name
end

local function quality_list()
  local list = {}
  for name, q in pairs(prototypes.quality) do
    if name ~= "quality-unknown" and not q.hidden then list[#list + 1] = { name = name, level = q.level } end
  end
  table.sort(list, function(a, b) return a.level < b.level end)
  return list
end

-- Flow statistics ids by name, from `*_quality_counts`. Reading a flow by name alone only counts normal quality.
local function flow_ids(quality_counts)
  local ids = {}
  for quality, counts in pairs(quality_counts) do
    for name in pairs(counts) do
      ids[name] = ids[name] or {}
      table.insert(ids[name], { name = name, quality = quality })
    end
  end
  return ids
end

-- Sum of the flows of `ids`, averaged over the window or for one sample of it.
local function sum_flow(stats, ids, category, precision, sample)
  local sum = 0
  for _, id in ipairs(ids) do
    sum = sum + stats.get_flow_count { name = id, category = category, precision_index = precision, sample_index = sample }
  end
  return sum
end

local function sig(id)
  if not id then return nil end
  local s = { type = id.type or "item", name = id.name }
  if id.quality and quality_name(id.quality) ~= "normal" then s.quality = quality_name(id.quality) end
  return s
end

local status_names = {}
for k, v in pairs(defines.entity_status) do status_names[v] = k end

local function status_of(e)
  local ok, s = pcall(function() return e.status end)
  if ok and s then return status_names[s] or tostring(s) end
  return nil
end

local function recipe_of(e)
  if e.type ~= "assembling-machine" and e.type ~= "furnace" and e.type ~= "rocket-silo" then return nil end
  local ok, r, q = pcall(e.get_recipe)
  if ok and r then return r.name, quality_name(q) end
  if e.type == "furnace" then
    local pr = e.previous_recipe
    if pr then
      local n = pr.name
      if type(n) ~= "string" then n = n.name end
      return n, quality_name(pr.quality)
    end
  end
  return nil
end

local function effects_of(e)
  local ok, eff = pcall(function() return e.effects end)
  if not ok or not eff then return {} end
  local result = {}
  for k, v in pairs(eff) do
    if math.abs(v) > 1e-9 then result[k] = round(v, 4) end
  end
  return result
end

local function sorted_key(tbl)
  local keys = {}
  for k in pairs(tbl) do keys[#keys + 1] = k end
  table.sort(keys)
  local parts = {}
  for _, k in ipairs(keys) do parts[#parts + 1] = k .. "=" .. tostring(tbl[k]) end
  return table.concat(parts, ",")
end

local function inventory_summary(inv)
  if not inv then return nil end
  local list = {}
  for _, item in pairs(inv.get_contents()) do
    local entry = { name = item.name, count = item.count }
    if quality_name(item.quality) ~= "normal" then entry.quality = quality_name(item.quality) end
    list[#list + 1] = entry
  end
  table.sort(list, function(a, b) return a.count > b.count end)
  return list
end

local function modules_of(e)
  local ok, inv = pcall(e.get_module_inventory)
  if ok and inv then return inventory_summary(inv) end
  return nil
end

local function modules_key(mods)
  if not mods then return "" end
  local parts = {}
  for _, m in ipairs(mods) do parts[#parts + 1] = m.count .. "x" .. m.name .. "@" .. (m.quality or "normal") end
  table.sort(parts)
  return table.concat(parts, ",")
end

-- Resolves where to look: a map tag (args.tag), an explicit position, or the player's position.
-- Returns surface, center (or nil for "whole surface"), radius.
local function resolve_area(default_radius)
  if args.tag and args.tag ~= "" then
    local needle = string.lower(args.tag)
    local surfaces = args.surface and { get_surface(args.surface) } or get_surfaces("*")
    for _, s in ipairs(surfaces) do
      for _, t in pairs(force.find_chart_tags(s)) do
        if string.find(string.lower(t.text or ""), needle, 1, true) then
          return s, t.position, args.radius or default_radius or 32
        end
      end
    end
    error("No map tag containing '" .. args.tag .. "' found.")
  end
  local surface = get_surface(args.surface)
  if args.position then return surface, args.position, args.radius or default_radius or 32 end
  if args.radius and player and player.surface == surface then
    return surface, player.position, args.radius
  end
  if default_radius and player and player.surface == surface then
    return surface, player.position, default_radius
  end
  return surface, nil, nil
end

local function area_filter(filter, center, radius)
  if center then
    filter.position = center
    filter.radius = radius
  end
  return filter
end

-- Converts API values (which may contain LuaObjects) into JSON-safe plain tables.
function plain(value, depth)
  depth = depth or 0
  local kind = type(value)
  if kind == "table" then
    if depth > 8 then return "..." end
    local result = {}
    for k, v in pairs(value) do result[k] = plain(v, depth + 1) end
    return result
  elseif kind == "userdata" then
    local ok, name = pcall(function() return value.name end)
    if ok and name then return name end
    local ok2, object_name = pcall(function() return value.object_name end)
    return ok2 and object_name or "userdata"
  elseif kind == "number" then
    if value ~= value or value == math.huge or value == -math.huge then return tostring(value) end
  end
  return value
end

local function signal_text(s)
  if not s or not s.name then return "<none>" end
  local text = s.name
  if s.type and s.type ~= "item" then text = s.type .. ":" .. text end
  if s.quality and quality_name(s.quality) ~= "normal" then text = text .. "@" .. quality_name(s.quality) end
  return text
end

local function networks_text(nets)
  if not nets then return "" end
  if nets.red and nets.green then return "" end
  if nets.red then return "(red)" end
  if nets.green then return "(green)" end
  return "(none)"
end

local function condition_text(c)
  if not c then return nil end
  local first = signal_text(c.first_signal) .. networks_text(c.first_signal_networks)
  local second
  if c.second_signal and c.second_signal.name then
    second = signal_text(c.second_signal) .. networks_text(c.second_signal_networks)
  else
    second = tostring(c.constant or 0)
  end
  return first .. " " .. (c.comparator or "<") .. " " .. second
end

local function decider_text(params)
  local parts = {}
  for i, c in ipairs(params.conditions or {}) do
    local prefix = (i > 1) and (string.upper(c.compare_type or "or") .. " ") or ""
    parts[#parts + 1] = prefix .. condition_text(c)
  end
  local outs = {}
  for _, o in ipairs(params.outputs or {}) do
    local value
    if o.copy_count_from_input == false then value = tostring(o.constant or 1) else value = "input count" end
    outs[#outs + 1] = signal_text(o.signal) .. " = " .. value .. networks_text(o.networks)
  end
  return "IF " .. (#parts > 0 and table.concat(parts, " ") or "<no condition>") ..
      " THEN output " .. (#outs > 0 and table.concat(outs, ", ") or "<nothing>")
end

local function arithmetic_text(p)
  local first = p.first_signal and p.first_signal.name and (signal_text(p.first_signal) .. networks_text(p.first_signal_networks)) or tostring(p.first_constant or 0)
  local second = p.second_signal and p.second_signal.name and (signal_text(p.second_signal) .. networks_text(p.second_signal_networks)) or tostring(p.second_constant or 0)
  return signal_text(p.output_signal) .. " = " .. first .. " " .. (p.operation or "*") .. " " .. second
end

local control_keys = {
  "circuit_enable_disable", "circuit_condition", "connect_to_logistic_network", "logistic_condition",
  "circuit_read_hand_contents", "circuit_hand_read_mode", "circuit_set_filters", "circuit_set_stack_size",
  "circuit_stack_control_signal", "read_contents", "read_contents_mode", "read_resources", "resource_read_mode",
  "read_from_train", "read_stopped_train", "train_stopped_signal", "send_to_train", "set_trains_limit",
  "trains_limit_signal", "read_trains_count", "trains_count_signal", "set_priority", "priority_signal",
  "set_recipe", "read_ingredients", "read_recipe_finished", "recipe_finished_signal", "read_working",
  "working_signal", "include_in_crafting", "include_fuel", "read_robot_stats", "read_logistics",
  "available_logistic_output_signal", "total_logistic_output_signal", "available_construction_output_signal",
  "total_construction_output_signal", "roboport_count_output_signal", "use_colors", "color_mode",
  "output_signal", "read_temperature", "temperature_signal", "set_filter", "read_rocket_parts",
  "read_moving_from", "read_moving_to", "read_items_mode", "mode_of_operation", "enabled",
}

local function control_behavior_of(e)
  local ok, cb = pcall(e.get_control_behavior)
  if not ok or not cb then return nil end
  local result = { kind = cb.object_name }
  if e.type == "decider-combinator" then
    local p = cb.parameters
    result.parameters = plain(p)
    result.expression = decider_text(p)
  elseif e.type == "arithmetic-combinator" then
    local p = cb.parameters
    result.parameters = plain(p)
    result.expression = arithmetic_text(p)
  elseif e.type == "selector-combinator" then
    result.parameters = plain(cb.parameters)
  elseif e.type == "constant-combinator" then
    result.enabled = cb.enabled
    local sections = {}
    for _, section in pairs(cb.sections) do
      local signals = {}
      for _, f in pairs(section.filters) do
        if f.value and f.value.name then
          signals[#signals + 1] = { signal = signal_text(f.value), count = f.min }
        end
      end
      sections[#sections + 1] = { group = section.group ~= "" and section.group or nil, active = section.active, signals = signals }
    end
    result.sections = sections
  end
  for _, key in ipairs(control_keys) do
    if result[key] == nil then
      local okk, value = pcall(function() return cb[key] end)
      -- Only report settings that are switched on / set; defaults are noise.
      if okk and value ~= nil and value ~= false then
        if key == "circuit_condition" or key == "logistic_condition" then
          if type(value) == "table" and value.first_signal and value.first_signal.name then
            result[key] = condition_text(value) .. (value.fulfilled and "  [currently TRUE]" or "  [currently FALSE]")
          end
        else
          result[key] = plain(value)
        end
      end
    end
  end
  return result
end

local wire_names = {}
for k, v in pairs(defines.wire_connector_id) do
  if not wire_names[v] or string.find(k, "combinator") then wire_names[v] = k end
end

local function connector_name(e, id)
  local is_combinator = e.type == "decider-combinator" or e.type == "arithmetic-combinator" or e.type == "selector-combinator"
  if id == 1 then return is_combinator and "input_red" or "red" end
  if id == 2 then return is_combinator and "input_green" or "green" end
  if id == 3 and is_combinator then return "output_red" end
  if id == 4 and is_combinator then return "output_green" end
  return wire_names[id] or tostring(id)
end

local function entity_ref(e)
  return e.name .. "#" .. tostring(e.unit_number or "?")
end

-- Returns wire info for circuit connectors (copper power wires are skipped) and the network ids touched.
local function wires_of(e)
  local ok, connectors = pcall(e.get_wire_connectors, false)
  if not ok or not connectors then return nil, {} end
  local list, nets = {}, {}
  for id, connector in pairs(connectors) do
    if connector.wire_type == defines.wire_type.red or connector.wire_type == defines.wire_type.green then
      local targets = {}
      for _, c in pairs(connector.connections) do
        local owner = c.target.owner
        targets[#targets + 1] = entity_ref(owner) .. ":" .. connector_name(owner, c.target.wire_connector_id)
      end
      local net_id = connector.network_id
      if #targets > 0 or (net_id and net_id > 0) then
        list[#list + 1] = { connector = connector_name(e, id), network_id = net_id, connected_to = targets, connector_id = id }
        if net_id and net_id > 0 then nets[net_id] = id end
      end
    end
  end
  if #list == 0 then return nil, nets end
  return list, nets
end

local function network_signals(e, connector_id)
  local ok, net = pcall(e.get_circuit_network, connector_id)
  if not ok or not net then return nil end
  local list = {}
  for _, s in pairs(net.signals or {}) do
    list[#list + 1] = { signal = signal_text(s.signal), count = s.count }
  end
  table.sort(list, function(a, b) return math.abs(a.count) > math.abs(b.count) end)
  return {
    network_id = net.network_id,
    color = (net.wire_type == defines.wire_type.red) and "red" or "green",
    connected_entities = net.connected_circuit_count,
    signals = list,
  }
end

-- Resolves entity references as printed by these tools: "name#unit_number" or "[gps=x,y,surface]".
-- game.get_entity_by_unit_number only works for a few entity types, so fall back to a name-filtered search.
local function resolve_refs(refs)
  local found, missing = {}, {}
  for _, ref in ipairs(refs or {}) do
    ref = tostring(ref)
    local entity
    local gx, gy, gs = string.match(ref, "%[gps=([%-%d%.]+),([%-%d%.]+),?([^%]]*)%]")
    if gx then
      local surface = get_surface(gs ~= "" and gs or nil)
      local hits = surface.find_entities_filtered { position = { x = tonumber(gx), y = tonumber(gy) }, radius = 0.6 }
      for _, e in ipairs(hits) do
        if e.unit_number and e.type ~= "character" and not string.find(e.type, "robot") then entity = e break end
      end
    else
      local name, unit = string.match(ref, "^([%w%-_]+)#(%d+)")
      unit = tonumber(unit or ref)
      if unit then
        local ok, e = pcall(game.get_entity_by_unit_number, unit)
        if ok and e then entity = e end
        if not entity and name and prototypes.entity[name] then
          for _, s in pairs(game.surfaces) do
            for _, e in pairs(s.find_entities_filtered { name = name }) do
              if e.unit_number == unit then entity = e break end
            end
            if entity then break end
          end
        end
      end
    end
    if entity then found[#found + 1] = entity else missing[#missing + 1] = ref end
  end
  if #found == 0 and #missing > 0 then
    error("Could not find entities " .. table.concat(missing, ", ") .. ". Use refs like 'decider-combinator#123' (with the name) or '[gps=x,y,surface]'.")
  end
  return found, missing
end

local function recipe_productivity(recipe_name, machine_effects)
  local rp = prototypes.recipe[recipe_name]
  local bonus = (machine_effects.productivity or 0)
  local fr = force.recipes[recipe_name]
  if fr then bonus = bonus + fr.productivity_bonus end
  if rp and bonus > rp.maximum_productivity then bonus = rp.maximum_productivity end
  if bonus < 0 then bonus = 0 end
  return bonus
end

-- Number of beacons affecting a machine.
local function beacon_count(e)
  local beacons = e.get_beacons and e.get_beacons()
  return beacons and #beacons or 0
end

-- Theoretical full-speed rates of a crafting machine on a recipe, per minute.
local function crafter_rates(e, recipe_name)
  local recipe = prototypes.recipe[recipe_name]
  local productivity = recipe_productivity(recipe_name, effects_of(e))
  local crafts = 60 * e.crafting_speed / recipe.energy
  local outputs, inputs = {}, {}
  for i, product in ipairs(recipe.products) do
    outputs[#outputs + 1] = { name = product.name, type = product.type, per_min = crafts * recipe.get_product_amount(i, productivity) }
  end
  for _, ingredient in ipairs(recipe.ingredients) do
    inputs[#inputs + 1] = { name = ingredient.name, type = ingredient.type, per_min = crafts * ingredient.amount }
  end
  return { productivity = productivity, crafts = crafts, outputs = outputs, inputs = inputs }
end

-- Theoretical full-speed item output of a mining drill on its current resource, per minute.
local function drill_rates(e)
  local target = e.mining_target
  local speed = e.prototype.mining_speed * (1 + e.speed_bonus)
  local result = { speed = speed, resource = target and target.name or nil, outputs = {} }
  if not target then return result end
  local properties = target.prototype.mineable_properties
  for _, product in pairs(properties.products) do
    if product.type == "item" then
      local amount = (product.amount or ((product.amount_min + product.amount_max) / 2)) * (product.probability or 1)
      result.outputs[#result.outputs + 1] = {
        name = product.name, type = product.type,
        per_min = 60 * speed / properties.mining_time * amount * (1 + e.productivity_bonus),
      }
    end
  end
  return result
end

local FLOW_PRECISIONS = {
  ["5s"] = "five_seconds", ["1m"] = "one_minute", ["10m"] = "ten_minutes", ["1h"] = "one_hour",
  ["10h"] = "ten_hours", ["50h"] = "fifty_hours", ["250h"] = "two_hundred_fifty_hours", ["1000h"] = "one_thousand_hours",
}

-- Statistics window ("10m") to a defines.flow_precision_index value.
local function flow_precision(window)
  local precision = defines.flow_precision_index[FLOW_PRECISIONS[window] or window]
  if not precision then error("Unknown window '" .. tostring(window) .. "'. Use one of 5s, 1m, 10m, 1h, 10h, 50h, 250h, 1000h.") end
  return precision
end

-- Requests on one logistic point that present plus incoming items don't cover yet.
-- Quality comparators ("rare or better") are treated as the exact quality.
local function point_shortfalls(point)
  local list = {}
  if not point.enabled or not point.filters then return list end
  local owner = point.owner
  local incoming = {}
  for _, item in pairs(point.targeted_items_deliver) do
    local key = item.name .. "@" .. quality_name(item.quality)
    incoming[key] = (incoming[key] or 0) + item.count
  end
  for _, filter in pairs(point.filters) do
    if filter.name and (filter.type == nil or filter.type == "item") and filter.count > 0 then
      local quality = filter.quality or "normal"
      local ok, present = pcall(owner.get_item_count, { name = filter.name, quality = quality })
      local coming = incoming[filter.name .. "@" .. quality] or 0
      local missing = filter.count - (ok and present or 0) - coming
      if missing > 0 then
        list[#list + 1] = { name = filter.name, quality = quality, missing = missing, incoming = coming }
      end
    end
  end
  return list
end

-- Lowercase text with rich-text tags read as their name: "[item=iron-ore] Load" becomes "iron-ore load".
local function plain_text(text)
  local replaced = string.gsub(text or "", "%[[^=%]]+=([^%]]*)%]", "%1")
  return string.lower(replaced):match("^%s*(.-)%s*$")
end

-- Lowercase text with rich-text tags removed: "[item=thruster] Ferry" becomes "ferry".
local function bare_text(text)
  local stripped = string.gsub(text or "", "%[[^%]]*%]", "")
  return string.lower(stripped):match("^%s*(.-)%s*$")
end

-- Picks one candidate ({ name, alias? }) by name. An exact name or alias wins.
-- Then a name that equals the query with tags removed, if it is the only one. Then a single substring match.
-- `kind` names the thing in errors, eg. "space platform".
local function pick_by_name(candidates, query, kind)
  local needle, bare = plain_text(query), bare_text(query)
  local matches, loose, names = {}, {}, {}
  for _, candidate in ipairs(candidates) do
    local name = plain_text(candidate.name)
    if name == needle or candidate.alias == query then return candidate end
    names[#names + 1] = candidate.name
    if bare ~= "" and bare_text(candidate.name) == bare then loose[#loose + 1] = candidate end
    if string.find(name, needle, 1, true) then matches[#matches + 1] = candidate end
  end
  if #loose == 1 then return loose[1] end
  if #loose > 1 then matches = loose end
  if #matches == 1 then return matches[1] end
  if #matches == 0 then
    error("No " .. kind .. " matching '" .. query .. "'. Known: " .. (#names > 0 and table.concat(names, ", ") or "none"))
  end
  local found = {}
  for _, candidate in ipairs(matches) do found[#found + 1] = candidate.name end
  error("'" .. query .. "' matches several " .. kind .. "s: " .. table.concat(found, ", ") .. ". Use the full name.")
end

-- A LuaSchedule as flat stops with wait conditions, plus interrupt names. nil gives empty lists.
local function schedule_stops(schedule)
  local stops, interrupts = {}, {}
  if not schedule then return stops, interrupts end
  local current = schedule.current
  for i, record in ipairs(schedule.get_records() or {}) do
    local conditions = {}
    for _, wait in ipairs(record.wait_conditions or {}) do
      local condition = wait.condition or {}
      conditions[#conditions + 1] = {
        type = wait.type,
        compare_type = wait.compare_type,
        ticks = wait.ticks,
        signal = condition.first_signal and signal_text(condition.first_signal) or nil,
        comparator = condition.comparator,
        constant = condition.constant,
        second_signal = condition.second_signal and signal_text(condition.second_signal) or nil,
      }
    end
    stops[#stops + 1] = { station = record.station or "?", current = i == current, temporary = record.temporary or false, conditions = conditions }
  end
  local ok, list = pcall(schedule.get_interrupts)
  if ok and list then
    for _, interrupt in ipairs(list) do interrupts[#interrupts + 1] = interrupt.name end
  end
  return stops, interrupts
end
