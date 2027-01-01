-- Crossing Pair with the two rows from author/example.json.
-- The reinforcements in the briefing are stock Marines. The custom rows
-- set a mineral grant and have independent counters in the script runtime.
local started
return function(frame, g)
    if not started then
        started = true
        for p = 1, 2 do
            local id = 260 + p
            if g.dat_rule("unit", p, id) == 1 then
                g.set_minerals(p, g.minerals(p) + g.dat("units", 8, id) // 256)
                g.set_deaths(p, id, g.deaths(p, id) + 1)
            end
        end
        g.log("DAT rows " .. g.dat_count("units") .. " armor "
            .. g.dat("units", 27, 261) .. "/" .. g.dat("units", 27, 262))
    end
    if frame == 8 or frame == 120 then
        -- Expose the extended values in each player's native resource
        -- snapshot only if the corresponding low-byte counter stayed zero.
        for p = 1, 2 do
            if g.deaths(p, 4 + p) == 0 then
                g.set_gas(p, g.deaths(p, 260 + p))
            end
        end
        g.log("DAT extended " .. g.deaths(1, 261) .. "/" .. g.deaths(2, 262)
            .. " stock " .. g.deaths(1, 5) .. "/" .. g.deaths(2, 6)
            .. " marines " .. #g.units(1, 0) .. "/" .. #g.units(2, 0)
            .. " minerals " .. g.minerals(1) .. "/" .. g.minerals(2))
    end
end
