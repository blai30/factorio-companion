-- Machine footprints and statuses in an area, for the dashboard's bottleneck heatmap.
local surface, center, radius = resolve_area(40)
if not center then center = { x = 0, y = 0 } end
radius = math.min(radius or 40, 400)

local types = { "assembling-machine", "furnace", "rocket-silo", "mining-drill", "lab", "beacon" }
local found = surface.find_entities_filtered { position = center, radius = radius, type = types, force = force }
local machines = {}
local limit = args.limit or 4000
for _, e in ipairs(found) do
  if #machines >= limit then break end
  local box = e.bounding_box
  machines[#machines + 1] = {
    x = round(box.left_top.x, 2),
    y = round(box.left_top.y, 2),
    w = round(box.right_bottom.x - box.left_top.x, 2),
    h = round(box.right_bottom.y - box.left_top.y, 2),
    name = e.name,
    recipe = recipe_of(e),
    status = e.type == "beacon" and "beacon" or (status_of(e) or "unknown"),
    ref = entity_ref(e),
  }
end

local belts = {}
if args.include_belts then
  for _, b in ipairs(surface.find_entities_filtered { position = center, radius = radius, type = { "transport-belt", "underground-belt", "splitter" } }) do
    if #belts >= 20000 then break end
    belts[#belts + 1] = { x = round(b.position.x, 1), y = round(b.position.y, 1) }
  end
end

-- Roboports just outside the circle can still cover it, so search a bit wider.
local roboports = {}
for _, roboport in ipairs(surface.find_entities_filtered { position = center, radius = radius + 64, type = "roboport", force = force }) do
  if #roboports >= 2000 then break end
  local cell = roboport.logistic_cell
  if cell then
    roboports[#roboports + 1] = {
      x = round(roboport.position.x, 1),
      y = round(roboport.position.y, 1),
      logistic_radius = cell.logistic_radius,
      construction_radius = cell.construction_radius,
    }
  end
end

out {
  surface = surface.name,
  center = pos(center),
  radius = radius,
  truncated = #found > limit or nil,
  machines = machines,
  belts = belts,
  roboports = roboports,
}
