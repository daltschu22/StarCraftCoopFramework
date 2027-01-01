-- Hold the Line. Use the generated Crosswind Basin co-op map and its
-- switches 249-252. A retry regroups forces at base on a fresh battlefield.
local sides, recovering, ended, squad
local elapsed, wave, due, interval = -1, 0, 720, 480
local kinds, caps = {0, 7, 2}, {24, 12, 6}

local function first(g, p, kind)
    local id = g.units(p, kind)[1]
    if id then return g.unit(id) end
end

local function start(g)
    if not g.switch(250) then return end
    local info = g.info()
    local list = {}
    for i = 1, #info.humans + 1 do
        local p = info.humans[i] or 6
        local home = p == 6 and 111 or 106
        local u = first(g, p, home)
        if not u then return end
        list[i] = {slot=p, home=home, x=u.x, y=u.y, pad=0, key="hold" .. p .. "_"}
    end
    sides = list
    if info.difficulty == "easy" or g.switch(249) then interval = 720 end
    if info.resumed and g.saved("holdMap") == info.mission then
        elapsed, wave = g.saved("holdTime"), g.saved("holdWave")
        due = elapsed + 720
        recovering = 0
        for i = 1, #sides do
            local s = sides[i]
            if s.slot ~= 6 then
                g.set_minerals(s.slot, g.saved(s.key .. "minerals"))
                g.set_gas(s.slot, g.saved(s.key .. "gas"))
                if not g.saved(s.key .. "base") then
                    g.remove(first(g, s.slot, s.home).id)
                end
            end
        end
        g.log("Regrouping after wave " .. wave)
    end
end

-- Visit a bounded number of pads per tick. The next snapshot, not the
-- creation request, decides whether another unit is still missing.
local function deploy(g, s, kind)
    for attempt = 1, 4 do
        local index = s.pad
        s.pad = (index + 1) % 49
        local x = s.x + (index % 7 - 3) * 48
        local y = s.y + (s.slot == 6 and 1 or -1) * (224 + index // 7 * 48)
        if g.walkable(x, y) and #g.nearby(x, y, 42) == 0 then
            return g.create(s.slot, kind, x, y)
        end
    end
    return false
end

local function rebuild(g, s)
    for i = 1, (s.slot == 6 and 1 or #kinds) do
        local units = g.units(s.slot, kinds[i])
        local count = g.saved(s.key .. kinds[i])
        if #units > count then
            g.remove(units[#units])
            return false
        elseif #units < count then
            deploy(g, s, kinds[i])
            return false
        end
    end
    return true
end

-- Encode two 14-bit map coordinates and whole HP in one exact integer.
-- Only slot/type/ordinal determine the matching fresh unit.
local function restorePositions(g)
    if not squad then
        squad = {next=1, blocked=0}
        for j = 1, #sides do
            local s = sides[j]
            for i = 1, (s.slot == 6 and 1 or #kinds) do
                local ids = g.units(s.slot, kinds[i])
                for k = 1, #ids do squad[#squad + 1] = ids[k] end
            end
        end
        if #squad ~= g.saved("holdPositions") then return true end
    end
    for index = squad.next, min(#squad, squad.next + 7) do
        local u = g.unit(squad[index])
        local value = g.saved("holdPos" .. index)
        local x, y = value % 16384, value // 16384 % 16384
        if u then
            g.set_hp(u.id, min(u.max_hp, value // 268435456))
            if u.x ~= x or u.y ~= y then
                local clear = g.walkable(x, y)
                local around = g.nearby(x, y, 112)
                for k = 1, #around do
                    local other = g.unit(around[k])
                    if other and other.id ~= u.id then
                        local dx, dy = other.x - x, other.y - y
                        if other.building or dx*dx + dy*dy < 48*48 then clear = false break end
                    end
                end
                if not clear or not g.move_to(u.id, x, y) then squad.blocked = squad.blocked + 1 end
            end
        end
        squad.next = index + 1
    end
    if squad.next <= #squad then return false end
    if squad.blocked > 0 then g.log("Blocked positions skipped " .. squad.blocked) end
    return true
end

local function checkpoint(g)
    local counts, positions = {}, {}
    for j = 1, #sides do
        local s = sides[j]
        for i = 1, (s.slot == 6 and 1 or #kinds) do
            local ids = g.units(s.slot, kinds[i])
            local n = #ids
            if n > caps[i] then
                g.log("Army too large for this checkpoint")
                return
            end
            counts[#counts + 1] = {key=s.key .. kinds[i], n=n}
            for k = 1, n do
                local u = g.unit(ids[k])
                positions[#positions + 1] = u.x + (u.y + u.hp * 16384) * 16384
            end
        end
    end
    if #positions <= 40 then
        g.save("holdPositions", #positions)
        for i = 1, #positions do g.save("holdPos" .. i, positions[i]) end
    else
        g.save("holdPositions", 0)
    end
    g.save("holdMap", g.info().mission)
    g.save("holdTime", elapsed)
    g.save("holdWave", wave)
    for i = 1, #counts do g.save(counts[i].key, counts[i].n) end
    for i = 1, #sides - 1 do
        local s = sides[i]
        g.save(s.key .. "minerals", g.minerals(s.slot))
        g.save(s.key .. "gas", g.gas(s.slot))
        g.save(s.key .. "base", first(g, s.slot, s.home) ~= nil)
    end
    if g.checkpoint() then g.log("Checkpoint requested after wave " .. wave) end
end

local function battle(g)
    local targets = {}
    for i = 1, #sides - 1 do
        local s = sides[i]
        local home = first(g, s.slot, s.home)
        if home then targets[#targets + 1] = home end
    end
    if #targets == 0 or not first(g, 6, 111) then
        ended = true
        g.set_switch(#targets == 0 and 252 or 251, true)
        return
    end
    if elapsed % interval ~= 0 then return end
    local target = targets[wave % #targets + 1]
    wave = wave + 1
    local enemy = g.units(6, 0)
    for i = 3, min(24, #enemy) do
        g.order(enemy[i], "attack_move", target.x, target.y)
    end
    g.log("Wave " .. wave .. " against P" .. target.slot)
    if #enemy < 18 then return deploy(g, sides[#sides], 0) end
end

return function(frame, g, ui)
    if ended or g.switch(251) or g.switch(252) then return end
    if not sides then start(g) end
    if not sides then return end
    if recovering then
        local ready = true
        if not squad then
            for i = 1, #sides do
                if not rebuild(g, sides[i]) then ready = false end
            end
        end
        if ready then ready = restorePositions(g) end
        recovering = recovering + 1
        ui.text(24, 76, 16, 0xffcc70ff, "Regrouping at base")
        if ready then
            g.log("Recovered at tick " .. elapsed)
            recovering, squad = nil, nil
        elseif recovering >= 144 then
            g.log("Regrouping blocked. Restart or retry the checkpoint.")
            g.set_switch(252, true)
            ended = true
        end
        return
    end

    elapsed = elapsed + 1
    local changed
    -- A spawn can defer a checkpoint past the next objective scan.
    if elapsed > 0 and (elapsed % 24 == 0 or elapsed >= due) then changed = battle(g) end
    if ended then return end
    local actions = g.actions()
    for i = 1, #sides - 1 do
        local s = sides[i]
        local p = s.slot
        ui.only(p)
        ui.rect(20, 68, 260, 84, 0x081724e5)
        ui.text(34, 78, 15, 0x78ebd6ff, "HOLD THE LINE    /    Wave " .. wave)
        if not first(g, p, s.home) then
            ui.text(34, 112, 15, 0xffcc70ff, "Build a Command Center")
        elseif #g.units(p, 0) >= caps[1] then
            ui.text(34, 112, 15, 0xffcc70ff, "Marine reserve at capacity")
        elseif g.minerals(p) >= 50 and g.gas(p) >= 25 then
            ui.button(600 + p, "Marine reserve    50M / 25G", 34, 104, 232, 36, p)
            for k = 1, #actions do
                local a = actions[k]
                if a.slot == p and a.id == 600 + p then
                    if deploy(g, s, 0) then
                        g.set_minerals(p, g.minerals(p) - 50)
                        g.set_gas(p, g.gas(p) - 25)
                        g.log("Marine reserve P" .. p)
                        changed = true
                    end
                    break
                end
            end
        else
            ui.text(34, 112, 15, 0xffcc70ff, "Reserve needs 50M and 25G")
        end
        ui.only(nil)
    end
    if elapsed >= due and not changed then
        checkpoint(g)
        due = elapsed + 720
    end
end
