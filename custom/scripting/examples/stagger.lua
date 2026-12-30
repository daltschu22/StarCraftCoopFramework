-- Watch a chosen opponent. After it takes HP damage, briefly interrupt
-- its actions. Each unit can stagger only once every 120 frames.
local seen = {}
local ready = {}

return function(frame, game, ui)
    local enemies = game.units(6, 37)
    local hp, cooldown = {}, {}
    local stunned = 0
    for i = 1, #enemies do
        local id = enemies[i]
        local u = game.unit(id)
        hp[id] = u.hp
        cooldown[id] = ready[id] or 0
        if seen[id] and u.hp < seen[id] and frame >= cooldown[id]
           and not u.invincible and not u.building then
            game.stun(id, 8)
            cooldown[id] = frame + 120
        end
        if game.unit(id).stun_ticks > 0 then stunned = stunned + 1 end
    end
    seen, ready = hp, cooldown
    if stunned > 0 then
        ui.rect(470, 98, 340, 40, 0x162337ee)
        ui.text(488, 105, 20, 0xf7d488ff, "Staggered enemies   " .. stunned)
    end
end
