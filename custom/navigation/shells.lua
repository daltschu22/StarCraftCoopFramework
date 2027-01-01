-- Script artillery. No native bullet, dummy unit or sprite is requested.
-- One 128-frame timing wheel per mission, four launches per frame.
local shells = {}
local flight = 128

function shells.new()
    return {wheel={}, bursts={}, active=0, launched=0, landed=0, cancelled=0,
            hits=0, kills=0, high=0, drawn=0, flashes=0}
end

local function strike(g, u, damage, credit)
    local remaining = damage - u.shields
    if remaining >= u.hp then return g.kill(u.id, credit), true end
    if u.shields > 0 and not g.set_shields(u.id, max(0, -remaining)) then return false end
    if remaining > 0 then return g.set_hp(u.id, u.hp - remaining) end
    return true
end

-- Resolve against current occupants. Only the first four eligible targets
-- in a bounded, rotating window can take damage from a given shell.
local function impact(s, g, p)
    local ids = g.nearby(p.x, p.y, 48)
    if #ids == 0 then return end
    local gun = g.unit(p.gun)
    local credit
    if gun and gun.slot == p.slot and gun.type == p.kind then credit = gun.id end
    local start = #ids > 16 and (p.seq % #ids) or 0
    local count = 0
    for i = 0, min(16, #ids) - 1 do
        local u = g.unit(ids[(start + i) % #ids + 1])
        if u and u.slot <= 8 and u.slot ~= p.slot and not u.air and not u.invincible
            and not (s.humans[p.slot] and s.humans[u.slot]) and not g.allied(p.slot, u.slot)
            and u.hp <= u.max_hp and u.shields <= u.max_shields then
            local ok, fatal = strike(g, u, p.damage, credit)
            if ok then
                count, s.hits = count + 1, s.hits + 1
                if fatal then s.kills = s.kills + 1 end
                if count == 4 then break end
            end
        end
    end
end

-- Call before launching, once per simulation tick. A skipped update cancels
-- pending shots rather than replaying multiple ticks of damage at once.
function shells.step(s, frame, g)
    if s.frame == frame then return false end
    if not s.humans then
        local players = g.info().humans
        s.humans = {}
        for i = 1, #players do s.humans[players[i]] = true end
        s.map = g.map()
    elseif frame ~= s.frame + 1 then
        s.cancelled = s.cancelled + s.active
        s.wheel, s.bursts, s.active = {}, {}, 0
    end
    s.frame, s.drawn, s.flashes = frame, 0, 0
    local index = frame % flight + 1
    local due = s.wheel[index]
    s.bursts[frame % 6 + 1] = due
    s.wheel[index], s.batch = nil, nil
    if due then
        for i = 1, #due do impact(s, g, due[i]) end
        s.active, s.landed = s.active - #due, s.landed + #due
    end
    return true
end

-- Save the gun's position and handle. The ground endpoint never tracks a
-- unit. The caller owns its weapon's range, type, cost and fire rate.
function shells.fire(s, g, slot, id, x, y, damage)
    if not s.frame or (s.batch and #s.batch == 4) or
        x < 0 or x >= s.map.width or y < 0 or y >= s.map.height or
        x % 1 ~= 0 or y % 1 ~= 0 or damage < 1 or damage > 65535 or damage % 1 ~= 0 then
        return false
    end
    local gun = g.unit(id)
    if not gun or gun.slot ~= slot or gun.disabled or gun.invincible then return false end
    if not s.batch then
        s.batch = {start=s.frame}
        s.wheel[s.frame % flight + 1] = s.batch
    end
    s.active, s.launched = s.active + 1, s.launched + 1
    if s.active > s.high then s.high = s.active end
    s.batch[#s.batch + 1] = {
        slot=slot, gun=id, kind=gun.type, seq=s.launched, damage=damage,
        fromX=gun.x, fromY=gun.y, x=x, y=y, dx=x-gun.x, dy=y-gun.y
    }
    return true
end

-- Evaluate parabolas directly from launch time. Sampling is visual only.
-- Even at saturation we submit at most 384 projectiles and 24 impact rings.
function shells.draw(s, ui, budget)
    budget = min(budget or 384, 384)
    if not ui or budget <= 0 then return end
    local circle = ui.world.circle
    ui.world.fog(true)
    local active, marks, fraction = s.active, min(s.active, budget), 0
    if active > 0 then
        for i = 1, flight do
            local batch = s.wheel[i]
            if batch then
                local age = s.frame - batch.start
                local up = 12 + age * (flight - age) // 32
                for n = 1, #batch do
                    fraction = fraction + marks
                    if fraction >= active then
                        fraction = fraction - active
                        local p = batch[n]
                        circle(p.fromX + p.dx * age // flight, p.fromY + p.dy * age // flight,
                               up, 4, 0, 0xffdd82ff)
                    end
                end
            end
        end
    end
    s.drawn = marks
    for i = 1, 6 do
        local batch = s.bursts[i]
        if batch then
            local radius = (s.frame - batch.start - flight + 1) * 8
            for j = 1, #batch do
                local p = batch[j]
                circle(p.x, p.y, 0, radius, 3, 0xff8446dd)
            end
            s.flashes = s.flashes + #batch
        end
    end
end

return shells
