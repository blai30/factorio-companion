-- Groups crafting machines and mining drills by setup and computes their theoretical full-speed rates.
local all_surfaces = args.surface == "*" or args.surface == "all"
if all_surfaces then args.surface = nil end
local surface, center, radius = resolve_area(nil)
local surfaces = { surface }
if all_surfaces and not center then surfaces = get_surfaces("*") end

local item_filter = args.item
local recipe_filter = args.recipe
local include_drills = args.include_drills ~= false

local function recipe_matches(recipe_name)
  if recipe_filter and recipe_name ~= recipe_filter then return false end
  if not item_filter then return true end
  local r = prototypes.recipe[recipe_name]
  if not r then return false end
  for _, p in pairs(r.products) do if p.name == item_filter then return true end end
  for _, i in pairs(r.ingredients) do if i.name == item_filter then return true end end
  return false
end

local groups, order = {}, {}
local function group_for(key, init)
  local g = groups[key]
  if not g then
    g = init()
    g.count = 0
    g.status = {}
    g.sample_positions = {}
    groups[key] = g
    order[#order + 1] = key
  end
  return g
end

local function track(g, e, s)
  g.count = g.count + 1
  local st = status_of(e) or "unknown"
  g.status[st] = (g.status[st] or 0) + 1
  if #g.sample_positions < 3 then g.sample_positions[#g.sample_positions + 1] = gps(e.position, s) end
end

local scanned = 0
for _, s in ipairs(surfaces) do
  local types = { "assembling-machine", "furnace", "rocket-silo" }
  if include_drills then types[#types + 1] = "mining-drill" end
  for _, e in pairs(s.find_entities_filtered(area_filter({ type = types, force = force }, center, radius))) do
    scanned = scanned + 1
    if e.type == "mining-drill" then
      local target = e.mining_target
      local resource = target and target.name or "none"
      local products = target and target.prototype.mineable_properties.products or {}
      local matches = (not recipe_filter) and (not item_filter)
      if item_filter then
        for _, p in pairs(products) do if p.name == item_filter then matches = true end end
      end
      if matches then
        local mods = modules_of(e)
        local eff = effects_of(e)
        local key = table.concat({ s.name, "drill", e.name, quality_name(e.quality), resource, modules_key(mods), sorted_key(eff) }, "|")
        local g = group_for(key, function()
          local speed = e.prototype.mining_speed * (1 + e.speed_bonus)
          local entry = {
            kind = "mining-drill", surface = s.name, machine = e.name, machine_quality = quality_name(e.quality),
            resource = resource, modules = mods, effects = eff,
            mining_speed = round(speed, 4),
            productivity = round(e.productivity_bonus, 4),
          }
          if target then
            local mining_time = target.prototype.mineable_properties.mining_time
            local per_drill = {}
            for _, p in pairs(products) do
              if p.type == "item" then
                local amount = p.amount or ((p.amount_min + p.amount_max) / 2)
                amount = amount * (p.probability or 1)
                per_drill[p.name] = round(60 * speed / mining_time * amount * (1 + e.productivity_bonus), 4)
              end
            end
            if target.prototype.infinite_resource then
              entry.note = "Fluid/infinite resource: actual output depends on the resource yield; see production stats."
            end
            entry.output_per_min_each = per_drill
          end
          return entry
        end)
        track(g, e, s)
      end
    else
      local recipe_name, recipe_quality = recipe_of(e)
      if recipe_name and recipe_matches(recipe_name) then
        local mods = modules_of(e)
        local eff = effects_of(e)
        local key = table.concat({ s.name, recipe_name, recipe_quality or "", e.name, quality_name(e.quality), modules_key(mods), sorted_key(eff) }, "|")
        local g = group_for(key, function()
          local r = prototypes.recipe[recipe_name]
          local prod = recipe_productivity(recipe_name, eff)
          local crafts = 60 * e.crafting_speed / r.energy
          local outputs, inputs = {}, {}
          for i, p in ipairs(r.products) do
            outputs[#outputs + 1] = { name = p.name, type = p.type, per_min_each = round(crafts * r.get_product_amount(i, prod), 4) }
          end
          for _, ing in ipairs(r.ingredients) do
            inputs[#inputs + 1] = { name = ing.name, type = ing.type, per_min_each = round(crafts * ing.amount, 4) }
          end
          return {
            kind = "crafting", surface = s.name, recipe = recipe_name,
            recipe_quality = recipe_quality ~= "normal" and recipe_quality or nil,
            machine = e.name, machine_quality = quality_name(e.quality),
            modules = mods, effects = eff,
            beacon_count = (function() local b = e.get_beacons and e.get_beacons() return b and #b or 0 end)(),
            crafting_speed = round(e.crafting_speed, 4),
            productivity = round(prod, 4),
            crafts_per_min_each = round(crafts, 4),
            outputs = outputs,
            inputs = inputs,
          }
        end)
        track(g, e, s)
      end
    end
  end
end

local list = {}
for _, key in ipairs(order) do
  local g = groups[key]
  local working = (g.status.working or 0) + (g.status.normal or 0)
  g.working_fraction = round(working / g.count, 3)
  if g.outputs then
    for _, o in ipairs(g.outputs) do o.per_min_total = round(o.per_min_each * g.count, 2) end
    for _, i in ipairs(g.inputs) do i.per_min_total = round(i.per_min_each * g.count, 2) end
  end
  if g.output_per_min_each then
    g.output_per_min_total = {}
    for n, v in pairs(g.output_per_min_each) do g.output_per_min_total[n] = round(v * g.count, 2) end
  end
  list[#list + 1] = g
end
table.sort(list, function(a, b) return a.count > b.count end)

local limit = args.limit or 40
local trimmed = {}
for i = 1, math.min(limit, #list) do trimmed[i] = list[i] end

out {
  scope = center and { surface = surface.name, center = pos(center), radius = radius } or { surfaces = #surfaces == 1 and surfaces[1].name or "all" },
  machines_scanned = scanned,
  total_groups = #list,
  note = "Rates are theoretical (100% uptime) using the machine's current speed/productivity incl. modules, beacons, quality and research. Compare with working_fraction/status and get_production_stats for actual throughput.",
  groups = trimmed,
}
