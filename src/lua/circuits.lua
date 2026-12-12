-- Maps circuit networks in an area: which entities share each red/green network, what each combinator
-- computes, and the live signal values on each network.
local seed_entities = {}
local surface, center, radius
if args.refs and #args.refs > 0 then
  seed_entities = resolve_refs(args.refs)
else
  surface, center, radius = resolve_area(20)
  if not center then error("Pass a position, tag or radius (or refs) to choose where to look.") end
end

local candidates
if #seed_entities > 0 then
  candidates = seed_entities
else
  candidates = surface.find_entities_filtered(area_filter({}, center, radius))
end

local networks = {}
local members = {}
local function note_member(e, wires)
  for _, w in ipairs(wires) do
    local id = w.network_id
    if id and id > 0 and (not args.network_id or id == args.network_id) then
      local net = networks[id]
      if not net then
        net = network_signals(e, w.connector_id) or { network_id = id }
        net.members = {}
        networks[id] = net
      end
      net.members[#net.members + 1] = entity_ref(e) .. ":" .. w.connector
      members[entity_ref(e)] = e
    end
  end
end

for _, e in ipairs(candidates) do
  if e.valid and e.unit_number then
    local wires = wires_of(e)
    if wires then note_member(e, wires) end
  end
end

-- When seeded by refs, pull in everything directly wired to the seeds so the picture is complete.
if #seed_entities > 0 then
  local frontier = {}
  for _, e in pairs(members) do frontier[#frontier + 1] = e end
  for _, e in ipairs(frontier) do
    local ok, connectors = pcall(e.get_wire_connectors, false)
    if ok and connectors then
      for _, connector in pairs(connectors) do
        for _, c in pairs(connector.connections) do
          local other = c.target.owner
          if other.unit_number and not members[entity_ref(other)] then
            local wires = wires_of(other)
            if wires then note_member(other, wires) end
          end
        end
      end
    end
  end
end

local entities = {}
local limit = args.limit or 60
local count = 0
local skip_types = { ["electric-pole"] = true }
for ref, e in pairs(members) do
  count = count + 1
  if count <= limit then
    local wires = wires_of(e)
    local entry = { ref = ref, type = e.type, position = pos(e.position), gps = gps(e.position, e.surface), status = status_of(e) }
    if not skip_types[e.type] then
      local cb = control_behavior_of(e)
      if cb then
        entry.expression = cb.expression
        cb.expression = nil
        cb.parameters = (e.type == "selector-combinator") and cb.parameters or nil
        entry.control = cb
      end
      local recipe_name = recipe_of(e)
      if recipe_name then entry.recipe = recipe_name end
    end
    entry.wires = {}
    for _, w in ipairs(wires or {}) do
      entry.wires[#entry.wires + 1] = { connector = w.connector, network_id = w.network_id, connected_to = w.connected_to }
    end
    entities[#entities + 1] = entry
  end
end
table.sort(entities, function(a, b)
  if a.position.y ~= b.position.y then return a.position.y < b.position.y end
  return a.position.x < b.position.x
end)

local net_list = {}
for _, net in pairs(networks) do
  if net.signals and #net.signals > 40 then
    local trimmed = {}
    for i = 1, 40 do trimmed[i] = net.signals[i] end
    net.signals_total = #net.signals
    net.signals = trimmed
  end
  net_list[#net_list + 1] = net
end
table.sort(net_list, function(a, b) return a.network_id < b.network_id end)

out {
  scope = center and { surface = surface.name, center = pos(center), radius = radius } or { seeded_by = args.refs },
  tick = game.tick,
  network_count = #net_list,
  networks = net_list,
  entity_count = count,
  entities = entities,
  notes = "Combinator connectors: input_red/input_green read signals, output_red/output_green emit. Combinator outputs appear on the network one tick after inputs change. Signal values are a single-tick snapshot; use advance_ticks + re-read to watch them change.",
}
