-- A second production option at the selected Barracks. One job per commander.
-- Change this recipe to reference other existing ground unit and building IDs.
local recipe = {
    name="Scout", unit=2, producer=111, tech=112, depot=109,
    minerals=75, gas=25, frames=240, limit=4,
    needsTech="Build an Academy", needsRoom="Need a free Supply Depot"
}
local states = {}
local cyan, gold, white = 0x78ebd6ff, 0xffcc70ff, 0xeef6ffff

local function grounded(g, id, p, kind)
    local u = id and g.unit(id)
    if u and u.slot == p and u.type == kind and u.building and not u.air and not u.disabled then
        return u
    end
end

local function capacity(g, p)
    local ids = g.units(p, recipe.depot)
    local room = 0
    for i = 1, min(#ids, 64) do
        if grounded(g, ids[i], p, recipe.depot) then room = room + 1 end
        if room == recipe.limit then break end
    end
    local own = g.units(p, recipe.unit)
    return #own < room, own[#own] or 0
end

local function available(g, p, paid)
    local labs = g.units(p, recipe.tech)
    local tech = false
    for i = 1, min(#labs, 32) do
        if grounded(g, labs[i], p, recipe.tech) then tech = true break end
    end
    if not tech then return recipe.needsTech end
    local room, highest = capacity(g, p)
    if not room then return recipe.needsRoom end
    if not paid and (g.minerals(p) < recipe.minerals or g.gas(p) < recipe.gas) then
        return "Need " .. recipe.minerals .. " minerals and " .. recipe.gas .. " gas"
    end
    return nil, highest
end

local function notice(g, s, f, text)
    s.message, s.untilFrame = text, f + 72
    g.log("P" .. s.slot .. " " .. text)
end

local function refund(g, s, f, reason)
    local p = s.slot
    g.set_minerals(p, min(4294967295, g.minerals(p) + recipe.minerals))
    g.set_gas(p, min(4294967295, g.gas(p) + recipe.gas))
    s.job = nil
    notice(g, s, f, reason .. " / refunded")
end

-- A clear exit is distinct from the player's rally point. A target on the
-- other side of the map never bypasses travel, terrain or intervening combat.
local function exit(g, building)
    local map = g.map()
    for i = 1, 5 do
        local x = building.x + ({0, -64, 64, -128, 128})[i]
        local y = building.y + 128
        if x >= 32 and x < map.width - 32 and y < map.height - 32
            and g.walkable(x, y) and #g.nearby(x, y, 48) == 0 then
            return x, y
        end
    end
end

local function progress(g, s, f, action)
    local p, j = s.slot, s.job
    if j.released then
        -- The native create call stages a request and returns no unit ID.
        -- Never repeat or refund a request that might have succeeded.
        local ids = g.nearby(j.x, j.y, 72, p, recipe.unit)
        local candidate
        for i = 1, #ids do
            if ids[i] > j.highest then
                if candidate then
                    s.job = nil
                    notice(g, s, f, "Multiple arrivals / rally manually")
                    return
                end
                candidate = ids[i]
            end
        end
        if candidate then
            local sent = g.order(candidate, "move", j.rx, j.ry)
            s.job = nil
            notice(g, s, f, sent and "Rally ordered" or "Rally manually")
        elseif f - j.released >= 24 then
            s.job = nil
            notice(g, s, f, "Arrival unconfirmed / check exit")
        end
        return
    end
    if action and action.id == 520 + p then return refund(g, s, f, "Cancelled") end
    local building = grounded(g, j.source, p, recipe.producer)
    if not building then return refund(g, s, f, "Producer lost") end
    if f < j.due or (f - j.due) % 24 ~= 0 then return end
    local reason, highest = available(g, p, true)
    if reason then return refund(g, s, f, "Requirements lost") end
    local x, y = exit(g, building)
    if not x then
        if f >= j.due + 120 then return refund(g, s, f, "Exit blocked") end
        return
    end
    if not g.create(p, recipe.unit, x, y) then return refund(g, s, f, "Creation rejected") end
    j.released, j.x, j.y, j.highest = f, x, y, highest
    g.log("P" .. p .. " production requested")
end

local function update(g, s, f, a)
    local p = s.slot
    local building = grounded(g, g.selected(p)[1], p, recipe.producer)
    local id = building and building.id
    if id ~= s.selected then s.selected, s.since = id, f end
    if s.job then
        progress(g, s, f, a)
    elseif id and a and a.id == 510 + p and a.issued >= s.since and a.x then
        local reason = available(g, p, false)
        if reason then return notice(g, s, f, reason) end
        if not g.walkable(a.x, a.y) then return notice(g, s, f, "Choose walkable ground") end
        g.set_minerals(p, g.minerals(p) - recipe.minerals)
        g.set_gas(p, g.gas(p) - recipe.gas)
        s.job = {source=id, due=f + recipe.frames, rx=a.x, ry=a.y}
        g.log("P" .. p .. " production started")
    end
end

local function draw(g, ui, s, f)
    local p, j = s.slot, s.job
    local note = s.untilFrame and f < s.untilFrame and s.message
    if not s.selected and not j and not note then return end
    ui.only(p)
    ui.rect(20, 168, 300, 96, 0x081724e5)
    ui.rect(20, 168, 3, 96, cyan)
    ui.text(34, 178, 15, cyan, "PRODUCTION    /    P" .. p .. "    /    " .. recipe.name)
    if j then
        ui.world.circle(j.rx, j.ry, 0, 34, 2, cyan)
        if j.released then
            ui.text(34, 216, 16, white, "Waiting for arrival")
        else
            local done = min(recipe.frames, f + recipe.frames - j.due)
            local width = done * 270 // recipe.frames
            ui.rect(34, 206, 270, 4, 0x344959ff)
            if width > 0 then ui.rect(34, 206, width, 4, cyan) end
            ui.button(520 + p, f >= j.due and "Exit blocked / Cancel" or "Cancel and refund", 34, 218, 270, 34, p)
        end
    elseif note then
        ui.text_box(34, 210, 270, 16, gold, note)
    else
        local reason = available(g, p, false)
        if reason then
            ui.text_box(34, 210, 270, 16, gold, reason)
        else
            local cost = recipe.minerals .. "M / " .. recipe.gas .. "G"
            ui.target_button(510 + p, "Order + rally    " .. cost, 34, 207, 270, 42, p)
        end
    end
    ui.only(nil)
end

return function(frame, g, ui)
    local humans = g.info().humans
    local actions = g.actions()
    for i = 1, #humans do
        local p = humans[i]
        local s = states[p] or {slot=p}
        states[p] = s
        local action
        for k = 1, #actions do
            if actions[k].slot == p then action = actions[k] end
        end
        update(g, s, frame, action)
        draw(g, ui, s, frame)
    end
end
