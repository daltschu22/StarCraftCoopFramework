return function(f,g)
    local bases=g.units(1,106)
    if #bases>0 then g.set_minerals(1, #bases) end
    g.set_minerals(2, #g.selected(2))
end
