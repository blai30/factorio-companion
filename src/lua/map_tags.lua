local list = {}
for _, s in ipairs(all_surfaces()) do
  for _, t in pairs(force.find_chart_tags(s)) do
    list[#list + 1] = {
      text = t.text,
      icon = t.icon and signal_text(t.icon) or nil,
      surface = s.name,
      position = pos(t.position),
      gps = gps(t.position, s),
    }
  end
end
out { count = #list, tags = list }
