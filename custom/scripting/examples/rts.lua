-- Crosswind Basin. Reserve switches 249-252. The map owns both endings.
local rts = import("rts")
local cpu, factory, base = 6, 111, 106
local barracks, headquarters = rts.track(cpu, factory), {}
local army = {kind=0, reserve=2, radius=320, limit=30}
local aid = {button=400, support=7, trooper=0, range=160, radius=96, hp=16, cost=25, cooldown=240}
local regular = {raid=720, reinforce=144, size=5, bonus=0}
local easy = {raid=960, reinforce=240, size=3, bonus=25}
local players, rules, start, ended, turn = {}, nil, nil, nil, 0
local cyan, gold, white = 0x78ebd6ff, 0xffcc70ff, 0xeef6ffff

local function hud(frame, g, ui, player)
    local p = player.slot
    ui.only(p)
    ui.rect(20, 68, 260, 90, 0x081724e5)
    ui.rect(20, 68, 3, 90, cyan)
    ui.text(34, 78, 15, cyan, "SURVEY CORPS    /    P" .. p)
    if player.mark and frame < player.mark then
        ui.world.circle(player.x, player.y, 0, aid.radius, 2, cyan)
        ui.world.text(player.x, player.y, 42, 15, white, "Field aid")
    end
    if frame < player.ready then
        local remaining = player.ready - frame
        ui.text(34, 109, 16, white, "Field aid recharging")
        ui.rect(34, 137, 230, 4, 0x314854ff)
        local width = 230 * (aid.cooldown - remaining) // aid.cooldown
        if width > 0 then ui.rect(34, 137, width, 4, cyan) end
    elseif player.miss and frame < player.miss then
        ui.text(34, 106, 15, gold, "Target wounded Marines")
        ui.text(34, 127, 15, white, "near one of your SCVs.")
    elseif g.gas(p) < aid.cost then
        ui.text(34, 112, 16, gold, "Field aid needs " .. aid.cost .. " gas")
    else
        ui.target_button(aid.button + p, "Field aid    /    " .. aid.cost .. " gas", 34, 106, 230, 38, p)
    end
    ui.only(nil)
end

local function arm(g)
    local info = g.info()
    if not barracks(g) then return end
    for i = 1, #info.humans do
        local p = info.humans[i]
        if p == cpu or g.allied(cpu, p) or g.allied(p, cpu) then return end
        headquarters[p] = headquarters[p] or rts.track(p, base)
        if not headquarters[p](g) then return end
    end
    rules = (info.difficulty == "easy" or g.switch(249)) and easy or regular
    for i = 1, #info.humans do
        local p = info.humans[i]
        players[p] = {slot=p, ready=0}
    end
    g.log("Basin armed")
    return true
end

return function(frame, g, ui, production)
    if ended then return end
    if not start then
        if not g.switch(250) or g.switch(251) or g.switch(252) or not arm(g) then return end
        start = frame
    end
    local elapsed = frame - start
    if elapsed % 24 == 0 then
        local targets = {}
        for p = 1, 8 do
            if players[p] then
                local hq = headquarters[p](g)
                if hq then targets[#targets + 1] = hq end
            end
        end
        local post = barracks(g)
        if #targets == 0 or not post then
            -- Defeat takes precedence if both sides fall between samples.
            ended = #targets == 0 and 252 or 251
            g.set_switch(ended, true)
            g.log("Objective switch " .. ended)
            return
        end
        if elapsed > 0 and elapsed % rules.reinforce == 0 then
            rts.reinforce(g, post, army)
        end
        if elapsed > 0 and elapsed % rules.raid == 0 then
            local target = targets[turn % #targets + 1]
            local sent = rts.raid(g, post, target, army, rules.size)
            if sent > 0 then
                turn = turn + 1
                g.log("Raid on P" .. target.slot .. " with " .. sent)
            end
        end
    end
    local actions = g.actions()
    for i = 1, #actions do
        local a = actions[i]
        local p = players[a.slot]
        if p and a.id == aid.button + p.slot then
            local count = rts.aid(g, p, a, aid, frame)
            if count == 0 then
                p.miss = frame + 48
            else
                g.log("P" .. p.slot .. " healed " .. count)
            end
        end
    end
    for slot = 1, 8 do
        local p = players[slot]
        if p then
            if rules.bonus > 0 then rts.income(g, p, rules.bonus) end
            hud(frame, g, ui, p)
        end
    end
    if production then
        production(frame, g, ui)
        -- A reservation or refund belongs to this tick, outside earned income.
        if rules.bonus > 0 then
            for slot = 1, 8 do
                if players[slot] then players[slot].previous = g.minerals(slot) end
            end
        end
    end
end
