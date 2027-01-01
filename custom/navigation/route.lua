-- Select nearby ground troops, press Route, then choose a map point.
local nav = import("navigator")
local control = nav.new(16)
local feedback, last = {}, {}
local labels = {
    planning="Finding a path", moving="Following route", arrived="Arrived",
    cancelled="Route cancelled", released="Route released", partial="Some units arrived",
    ["goal-blocked"]="Choose an open destination", ["start-blocked"]="Move clear of the obstacle",
    disconnected="No open passage", limit="Try a closer waypoint", stalled="Group stalled",
    ["no-ground-units"]="Select your ground troops", spread="Bring the squad closer together",
    ["outside-map"]="Choose ground inside the map"
}

return function(frame, g, ui)
    local humans = g.info().humans
    local actions = g.actions()
    for i = 1, #actions do
        local a = actions[i]
        for k = 1, #humans do
            local slot = humans[k]
            if a.slot == slot and a.id == 840 + slot and a.x and a.y then
                local ok, result = nav.send(control, g, slot, g.selected(slot), a.x, a.y)
                if ok then feedback[slot] = nil
                else feedback[slot] = {untilFrame=frame+72, reason=result} end
            elseif a.slot == slot and a.id == 850 + slot then
                nav.cancel(control, g, slot)
                feedback[slot] = nil
            end
        end
    end
    nav.tick(control, frame, g)
    for i = 1, #humans do
        local slot = humans[i]
        local job, r, notice = control.active[slot], control.reports[slot], feedback[slot]
        local message = "Select a ground squad"
        if r then
            message = labels[r.status] or r.status
            if last[slot] ~= r.status then
                last[slot] = r.status
                g.log("P" .. slot .. " route " .. r.status .. " orders " .. r.orders .. " retries " .. r.replans)
            end
        end
        if notice and frame < notice.untilFrame then message = labels[notice.reason] or notice.reason end
        ui.only(slot)
        ui.rect(20, 68, 270, 84, 0x081724e5)
        ui.rect(20, 68, 3, 84, 0x78ebd6ff)
        ui.text(32, 78, 15, 0xeef6ffff, message)
        ui.target_button(840 + slot, "Route", 32, 103, 116, 37, slot)
        if job then
            ui.button(850 + slot, "Cancel", 156, 103, 118, 37, slot)
            ui.world.circle(r.x, r.y, 0, 20, 2, 0x78ebd6ff)
            for k = 1, #job.members do
                local m = job.members[k]
                if not m.done and m.sent then
                    if m.index > 1 then ui.world.circle(m.x, m.y, 0, 12, 2, 0xffcc70ff) end
                    break
                end
            end
        end
        ui.only(nil)
    end
end
