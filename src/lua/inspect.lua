-- Detailed look at entities: by unit number, the player's selection, or an area.
local function describe(e)
  local s = e.surface
  local d = {
    ref = entity_ref(e),
    name = e.name,
    type = e.type,
    quality = quality_name(e.quality),
    position = pos(e.position),
    gps = gps(e.position, s),
    direction = e.supports_direction and e.direction or nil,
    status = status_of(e),
  }
  local recipe_name, recipe_quality = recipe_of(e)
  if recipe_name then
    d.recipe = recipe_name
    if recipe_quality ~= "normal" then d.recipe_quality = recipe_quality end
    local eff = effects_of(e)
    d.crafting_speed = round(e.crafting_speed, 4)
    d.productivity = round(recipe_productivity(recipe_name, eff), 4)
    d.crafting_progress = round(e.crafting_progress, 3)
    d.products_finished = e.products_finished
  end
  if e.type == "assembling-machine" or e.type == "furnace" or e.type == "rocket-silo" or e.type == "mining-drill"
      or e.type == "lab" or e.type == "beacon" then
    d.modules = modules_of(e)
    d.effects = effects_of(e)
    local beacons = (e.type ~= "beacon") and e.get_beacons and e.get_beacons() or nil
    if beacons and #beacons > 0 then
      local summary = {}
      for _, b in ipairs(beacons) do
        local key = b.name .. "@" .. quality_name(b.quality) .. " [" .. modules_key(modules_of(b)) .. "]"
        summary[key] = (summary[key] or 0) + 1
      end
      d.beacons = summary
    end
  end
  if e.type == "mining-drill" then
    d.mining_target = e.mining_target and e.mining_target.name or nil
    d.mining_speed = round(e.prototype.mining_speed * (1 + e.speed_bonus), 4)
  end
  if e.type == "assembling-machine" or e.type == "furnace" then
    local ok_in, inv_in = pcall(e.get_inventory, defines.inventory.crafter_input)
    local ok_out, inv_out = pcall(e.get_inventory, defines.inventory.crafter_output)
    d.input_inventory = ok_in and inventory_summary(inv_in) or nil
    d.output_inventory = ok_out and inventory_summary(inv_out) or nil
  elseif e.type == "container" or e.type == "logistic-container" or e.type == "cargo-wagon" or e.type == "car"
      or e.type == "spider-vehicle" or e.type == "space-platform-hub" or e.type == "cargo-landing-pad" then
    local inv = e.get_inventory(defines.inventory.chest) or e.get_output_inventory()
    if inv then
      local contents = inventory_summary(inv)
      d.contents = contents
      d.slots_free = inv.count_empty_stacks()
      d.slots_total = #inv
    end
  end
  local ok_fluids, fluids = pcall(e.get_fluid_contents)
  if ok_fluids and fluids and next(fluids) then
    local list = {}
    for name, amount in pairs(fluids) do list[name] = round(amount, 1) end
    d.fluids = list
  end
  if e.type == "inserter" then
    d.pickup_target = e.pickup_target and entity_ref(e.pickup_target) or nil
    d.drop_target = e.drop_target and entity_ref(e.drop_target) or nil
    local held = e.held_stack
    if held and held.valid_for_read then d.held = held.name .. " x" .. held.count end
    if e.filter_slot_count and e.filter_slot_count > 0 then
      local filters = {}
      for i = 1, e.filter_slot_count do
        local f = e.get_filter(i)
        if f then filters[#filters + 1] = plain(f) end
      end
      if #filters > 0 then d.filters = filters; d.filter_mode = e.inserter_filter_mode end
    end
  end
  if e.type == "train-stop" then
    d.backer_name = e.backer_name
    d.trains_limit = e.trains_limit
    d.trains_count = e.trains_count
  end
  if e.type == "electric-pole" then
    d.electric_network_id = e.electric_network_id
  end
  local wires, nets = wires_of(e)
  d.wires = wires
  local cb = control_behavior_of(e)
  if cb then d.control_behavior = cb end
  if wires and args.include_signals ~= false then
    local sigs = {}
    for _, w in ipairs(wires) do
      if w.network_id and w.network_id > 0 then
        sigs[w.connector] = network_signals(e, w.connector_id)
      end
    end
    d.signals = sigs
  end
  return d
end

local entities = {}
local missing
if args.refs and #args.refs > 0 then
  entities, missing = resolve_refs(args.refs)
elseif args.selected or (not args.position and not args.tag and not args.radius and not args.name and not args.type) then
  if player and player.selected then entities[1] = player.selected end
  if #entities == 0 then
    error("Nothing is selected (the player isn't hovering over an entity in this snapshot). Pass a position, tag, name/type filter or refs instead.")
  end
else
  local surface, center, radius = resolve_area(10)
  local filter = area_filter({}, center, radius)
  if args.name then filter.name = args.name end
  if args.type then filter.type = args.type end
  if not center and not args.name and not args.type then
    error("Searching a whole surface needs a name or type filter.")
  end
  local found = surface.find_entities_filtered(filter)
  local origin = center or { x = 0, y = 0 }
  table.sort(found, function(a, b)
    local da = (a.position.x - origin.x) ^ 2 + (a.position.y - origin.y) ^ 2
    local db = (b.position.x - origin.x) ^ 2 + (b.position.y - origin.y) ^ 2
    return da < db
  end)
  local skip = { ["tile-ghost"] = true, ["character"] = true, ["construction-robot"] = true, ["logistic-robot"] = true, ["resource"] = true, ["tree"] = true, ["simple-entity"] = true, ["fish"] = true, ["item-entity"] = true, ["corpse"] = true }
  for _, e in ipairs(found) do
    if args.name or args.type or not skip[e.type] then entities[#entities + 1] = e end
  end
end

local limit = args.limit or 25
local result = {}
local type_counts = {}
for i, e in ipairs(entities) do
  type_counts[e.name] = (type_counts[e.name] or 0) + 1
  if i <= limit then result[#result + 1] = describe(e) end
end

out {
  total_found = #entities,
  counts_by_name = type_counts,
  shown = #result,
  not_found = missing and #missing > 0 and missing or nil,
  entities = result,
}
