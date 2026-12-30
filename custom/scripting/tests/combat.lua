-- Compare exact weapon damage with the HP that the engine removed.
local target, shooter, first, scaled, survived, protected, hits
local finished = false
return function(f, g)
    if f == 2 then
        target = g.units(6, 37)[1]
        shooter = g.units(1, 0)[1]
        if not target or not shooter then return end
        g.damage_rule(37, nil, 0)
        g.damage_rule(37, 0, 12)
        g.min_hp(target, 20)
        g.move_to(target, 352, 448)
        g.stun(target, 150)
        g.order(shooter, "attack", target)
        hits = 0
    end
    if not target or not shooter then return end
    local impacts = g.hits(0)
    for i=1,#impacts do
        local h = impacts[i]
        if h.target == target and h.source == shooter then
            hits = hits + 1
            local u = g.unit(target)
            if hits == 1 then
                first = h.raw_hp256
                scaled = h.hp256
                -- The next hit would deal ten times normal damage.
                g.set_hp(target, 21)
                g.damage_rule(37, 0, 1000)
            elseif u and not h.fatal and h.raw_hp256 * 10 > 21 * 256 then
                if u.hp256 >= 20 * 256 and u.hp256 < 21 * 256 then survived = true end
                if h.hp256 < 256 then protected = true end
            end
        end
    end
    if f == 300 and survived and protected then
        -- A finishing action must bypass a still-active weapon floor.
        finished = g.kill(target, shooter)
    end
    if f >= 410 then
        local checks = 0
        if survived then checks = checks | 1 end
        if protected then checks = checks | 2 end
        if hits >= 3 then checks = checks | 4 end
        if finished and not g.unit(target) then checks = checks | 8 end
        g.set_minerals(1,first or 0)
        g.set_minerals(2,scaled or 0)
        g.set_gas(1,checks)
        g.set_gas(2,g.unit(shooter).kills)
    end
end
