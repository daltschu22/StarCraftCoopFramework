-- Optional sustained barrage for selected deployed Siege Tanks.
local shells = import("shells")
local rounds = shells.new()
local tasks, ready, feedback = {}, {}, {}
local duration = 192
local spread = {
    {0,0}, {24,24}, {-24,-24}, {48,-24}, {-48,24}, {0,-48}, {0,48}, {0,0},
    {-24,24}, {24,-24}, {48,24}, {-48,-24}, {24,0}, {-24,0}, {48,0}, {-48,0}
}

local function deployed(g, id, slot, x, y)
    local u = g.unit(id)
    if not u or u.slot ~= slot or u.type ~= 30 or u.disabled or u.invincible then return false end
    local dx, dy = u.x - x, u.y - y
    local squared = dx*dx + dy*dy
    return squared >= 128*128 and squared <= 640*640
end

local function begin(frame, g, slot, x, y)
    if tasks[slot] or frame < (ready[slot] or 0) then return end
    local selected, guns = g.selected(slot), {}
    for i = 1, #selected do
        if deployed(g, selected[i], slot, x, y) then guns[#guns+1] = selected[i] end
    end
    if #guns == 0 then
        feedback[slot] = "Deploy tanks 128-640 px away"
        return
    end
    tasks[slot] = {start=frame, guns=guns, x=x, y=y, fired=0}
    feedback[slot] = nil
end

local function fire(frame, g, slot, task)
    local age = frame - task.start
    if age >= duration then
        tasks[slot] = nil
        return
    end
    -- Two guns per player per tick. A full selection gets one round
    -- per gun every six frames, regardless of the other commander's aim.
    local first = (age % 6) * 2 + 1
    for i = first, min(first + 1, #task.guns) do
        local id = task.guns[i]
        if deployed(g, id, slot, task.x, task.y) then
            local offset = spread[(age // 6 + 3*i + slot) % #spread + 1]
            local x = clamp(task.x + offset[1], 0, rounds.map.width - 1)
            local y = clamp(task.y + offset[2], 0, rounds.map.height - 1)
            if shells.fire(rounds, g, slot, id, x, y, 6) then
                task.fired = task.fired + 1
                ready[slot] = frame + 6
                g.delay_attacks(id, 8)
            end
        end
    end
end

return function(frame, g, ui)
    if not shells.step(rounds, frame, g) then return end
    local humans, actions = g.info().humans, g.actions()
    for i = 1, #actions do
        local a = actions[i]
        for j = 1, #humans do
            local slot = humans[j]
            if a.slot == slot then
                if a.id == 860 + slot and a.x and a.y then begin(frame, g, slot, a.x, a.y)
                elseif a.id == 870 + slot then tasks[slot] = nil end
            end
        end
    end
    local peak = rounds.high
    for i = 1, #humans do
        local slot = humans[i]
        if tasks[slot] then fire(frame, g, slot, tasks[slot]) end
    end
    shells.draw(rounds, ui)
    if rounds.high == 512 and peak < 512 then
        g.log("Artillery airborne 512 markers " .. rounds.drawn)
    end
    if rounds.active == 0 and rounds.flashes > 0 and not rounds.idle then
        g.log("Artillery landed " .. rounds.landed .. " hits " .. rounds.hits .. " kills " .. rounds.kills)
    end
    rounds.idle = rounds.active == 0
    for i = 1, #humans do
        local slot = humans[i]
        local task = tasks[slot]
        ui.only(slot)
        ui.rect(20, 68, 268, 86, 0x13181fea)
        ui.rect(20, 68, 3, 86, 0xffb451ff)
        if task then
            ui.text(32, 78, 15, 0xffe9bdff, "Barrage   /   " .. task.fired .. " fired")
            ui.button(870 + slot, "Cease fire", 32, 105, 132, 36, slot)
            ui.world.circle(task.x, task.y, 0, 48, 2, 0xffb451bb)
        else
            ui.text(32, 78, 15, 0xffe9bdff, feedback[slot] or "Select deployed Siege Tanks")
            ui.target_button(860 + slot, "Barrage", 32, 105, 132, 36, slot)
        end
        ui.only(nil)
    end
end
