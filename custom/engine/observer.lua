-- No gameplay writes. The client handles native movement and object pools.
local previous
return function(frame, g, ui)
    if frame == 8 then
        if g.map().width == 2048 then
            if g.walkable(512,1024) then
                g.log("Crossing center open")
            else
                g.log("Crossing center blocked")
            end
        elseif #g.units(6,42) > 0 then
            g.log("Volley air targets " .. #g.units(6,42))
        else
            g.log("Grid pylons " .. (#g.units(1,156) + #g.units(2,156)))
        end
    end
    if frame % 24 ~= 0 then return end
    local first = g.units(1,0)[1]
    if not first then return end
    local u = g.unit(first)
    if u and previous ~= u.order then
        previous = u.order
        g.log("P1 order " .. u.order .. " position " .. u.x .. " " .. u.y)
    end
end
