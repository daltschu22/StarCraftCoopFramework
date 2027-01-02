-- Private Roster map only. The native client consumes switches 1 and 2
-- on the next simulation frame and checks the Barracks and budget then.
return function(frame, g, ui)
    local count = g.dat_count("units") - 261
    for i = 1, count do
        local id = 260 + i
        local minerals = g.dat("units", 40, id)
        local gas = g.dat("units", 41, id)
        local supply = g.dat("units", 46, id) // 2
        ui.button(id, "Train " .. id .. "   " .. minerals .. " M   " .. gas .. " G   " .. supply .. " supply",
                  16, 16 + (i - 1) * 38, 320, 34, 1)
    end
    local actions = g.actions()
    for i = 1, #actions do
        local a = actions[i]
        if a.slot == 1 and a.id > 260 and a.id <= 260 + count then
            g.set_switch(a.id - 260, true)
        end
    end
end
