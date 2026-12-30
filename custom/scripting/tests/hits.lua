-- Two different weapons hit the same opponent. A second engagement
-- checks shield damage. No script writes are counted as impacts.
local marine, ghost, target, zealot
local shot, first, shield, weapon, fatal = 0, 0, 0, 0, 0
local ok = true
return function(frame, game, ui)
    if not marine then
        local enemies = game.units(6, 37)
        for i = 1, #enemies do
            if game.unit(enemies[i]).x < 640 then target = enemies[i] end
        end
        ghost = game.units(2, 1)[1]
        zealot = game.units(2, 65)[1]
        marine = game.units(1, 0)[1]
        if not (ghost and zealot and target and marine) then marine = nil return end
        game.set_hp(target, 34)
        game.delay_attacks(marine, 32)
        game.delay_attacks(zealot, 32)
    end
    react(frame, game, ui)
    local hits = game.hits()
    for i = 1, #hits do
        local h = hits[i]
        if h.target == target then
            if h.target_slot ~= 6 or h.target_type ~= 37 or h.hp256 <= 0 or h.shields256 ~= 0 then ok = false end
            if h.source == marine and h.source_slot == 1 and h.source_type == 0 and h.weapon == 0 then
                if shot == 0 then
                    shot = frame
                    if game.unit(target).stun_ticks ~= 8 then ok = false end
                end
            elseif h.source == ghost and h.source_slot == 2 and h.source_type == 1 and h.weapon ~= 0 then
                if first == 0 then
                    first, weapon = frame, h.weapon
                    if game.unit(target).stun_ticks ~= 0 then ok = false end
                end
            else
                ok = false
            end
            if h.fatal then
                fatal = frame
                if game.unit(h.target) then ok = false end
            end
        end
        if h.target == zealot and h.source_slot == 6 and h.source_type == 37
           and h.shields256 > 0 and h.hp256 == 0 and shield == 0 then
            shield = frame
        end
    end
    if frame == 220 then
        game.set_minerals(1, first)
        game.set_minerals(2, shot)
        game.set_gas(1, shield)
        game.set_gas(2, weapon * 1000 + (ok and fatal or 0))
    end
end
