-- The runner provides react(), the unchanged stagger.lua example.
-- Delay the Marine's first shot until the Zergling engages. After the hit,
-- hold fire so that the Zergling survives to resume attacking.
local marine, enemy, initial_hp, previous_hp
local first_hit, wounded, awake, resumed = 0, 0, 0, 0
local broken = false

return function(frame, game, ui)
    react(frame, game, ui)
    if not initial_hp then
        marine = game.units(1, 0)[1]
        local ids = game.units(6, 37)
        for i = 1, #ids do
            local z = game.unit(ids[i])
            if z.x < 640 then enemy = z.id end
        end
        if not (marine and enemy) then return end
        game.delay_attacks(marine, 32)
        initial_hp = game.unit(marine).hp
        previous_hp = game.unit(enemy).hp
        return
    end

    local m, z = game.unit(marine), game.unit(enemy)
    if not (m and z) then return end
    if wounded == 0 and z.hp < previous_hp then
        wounded = frame
        if z.stun_ticks ~= 8 then broken = true end
        game.delay_attacks(marine, 240)
    end
    previous_hp = z.hp
    if wounded > 0 and awake == 0 and not z.disabled then awake = frame end
    if m.hp < initial_hp then
        if first_hit == 0 then first_hit = frame end
        if wounded > 0 and frame > wounded + 4 and awake == 0 then broken = true end
        if awake > 0 and resumed == 0 then resumed = frame end
        game.set_hp(marine, initial_hp)
    end
    if frame == 220 then
        game.set_minerals(1, first_hit)
        game.set_minerals(2, wounded)
        game.set_gas(1, awake)
        game.set_gas(2, broken and 0 or resumed)
    end
end
