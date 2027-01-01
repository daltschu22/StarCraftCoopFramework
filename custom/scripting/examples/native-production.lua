-- The optional client's one-time game data change installs the command.
-- This observer has no order, creation, damage or resource writes.
return function(frame, g, ui)
    local humans = g.info().humans
    for i = 1, #humans do
        local slot = humans[i]
        local count = #g.units(slot, 2)
        ui.only(slot)
        ui.rect(16, 52, 266, 68, 0x081724e5)
        ui.rect(16, 52, 3, 68, 0x78ebd6ff)
        ui.text(28, 65, 14, 0x78ebd6ff, "BARRACKS  /  P" .. slot)
        ui.text(28, 89, 15, 0xffffffff, "Active Vultures   " .. count)
        ui.only(nil)
    end
end
