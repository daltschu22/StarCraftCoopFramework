-- Paired diagnostic only. The runner prepends a local 'stagger' boolean.
-- Mirrors observations into otherwise unused counters in the synthetic map.
local marine, zealot, enemy, start_x, start_y, start
local moved, hit, awake = 0, 0, 0
local verified = 0

return function(frame, game)
    if not start then
        marine = game.units(1, 0)[1]
        zealot = game.units(2, 65)[1]
        local candidates = game.units(6, 37)
        for i = 1, #candidates do
            local z = game.unit(candidates[i])
            if z.x < 640 then enemy = z.id end
        end
        if not (marine and zealot and enemy) then return end
        start = frame
        local z = game.unit(enemy)
        start_x, start_y = z.x, z.y
        game.set_hp(marine, 32)
        game.delay_attacks(marine, 240)
        game.set_shields(zealot, 12)
        if stagger then game.stun(enemy, 12) end
        return
    end

    local m, p, z = game.unit(marine), game.unit(zealot), game.unit(enemy)
    if frame == start + 1 then
        if m and m.hp == 32 then verified = verified + 1 end
        if m and m.ground_cooldown >= 238 and m.air_cooldown >= 238 then verified = verified + 2 end
        if p and p.shields == 12 then verified = verified + 4 end
        if z and (z.stun_ticks > 0) == stagger and z.disabled == stagger then
            verified = verified + 8
        end
        game.set_hp(marine, 37)
    end
    if frame == start + 2 and m and m.hp == 37 then verified = verified + 16 end
    if z and moved == 0 and (z.x ~= start_x or z.y ~= start_y) then moved = frame end
    if z and awake == 0 and not z.disabled then awake = frame end
    if m and frame > start + 1 and m.hp < 37 then
        if hit == 0 then hit = frame end
        game.set_hp(marine, 37)
    end
    if frame == 220 then
        game.set_minerals(1, moved)
        game.set_minerals(2, hit)
        game.set_gas(1, awake)
        game.set_gas(2, verified)
    end
end
