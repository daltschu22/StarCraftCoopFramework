-- Demo. P6 computer Marines, switch 248 to deploy a wave to location 1,
-- switch 247 to request one reinforcement at location 2.
local pressure = import("pressure")
local s = pressure.new()
local function center(g, id)
    local r = g.location(id)
    if r and r.right > r.left and r.bottom > r.top then
        return (r.left + r.right) // 2, (r.top + r.bottom) // 2
    end
end

return function(frame, g, ui)
    if g.switch(248) and not s.wave then
        local x, y = center(g, 1)
        if x and pressure.wave(s, g, 6, 0, x, y) then
            g.set_switch(248, false)
            g.log("Marine wave queued " .. #s.wave.ids)
        end
    end
    local held = frame < s.resume
    local active = s.wave
    pressure.tick(s, frame, g, ui)
    if not held and frame < s.resume then
        g.log("Wave pause at " .. frame .. " omitted hits " .. s.dropped)
    end
    if active and not s.wave then
        g.log("Wave totals sent " .. s.sent .. " skipped " .. s.skipped)
    end
    if g.switch(247) then
        local x, y = center(g, 2)
        if x and pressure.spawn(s, frame, g, 6, 0, x, y) then g.set_switch(247, false) end
    end
end
