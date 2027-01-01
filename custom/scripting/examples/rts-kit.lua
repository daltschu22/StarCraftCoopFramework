-- Reusable components. All state comes from the current simulation or the
-- caller's own tables. No camera, visibility or local timing affects commands.
local rts = {}

function rts.first(g, slot, kind)
    local id = g.units(slot, kind)[1]
    if id then return g.unit(id) end
end

-- Track one target until it dies, changes type or switches sides. Keep only
-- the handle between ticks. A missing target can reappear on a later tick.
function rts.track(slot, kind)
    local id
    return function(g)
        local u = id and g.unit(id)
        if u and u.slot == slot and u.type == kind then return u end
        u = rts.first(g, slot, kind)
        id = u and u.id
        return u
    end
end

-- Credit a percentage of positive net mineral income. Store the balance
-- after the credit so it never receives a second bonus. Carry fractions.
function rts.income(g, player, percent)
    local balance = g.minerals(player.slot)
    local gain = max(0, balance - (player.previous or balance))
    local scaled = gain * percent + (player.fraction or 0)
    player.fraction = scaled % 100
    local extra = min(4294967295 - balance, scaled // 100)
    if extra > 0 then g.set_minerals(player.slot, balance + extra) end
    player.previous = balance + extra
    return extra
end

-- Resolve a point at delivery. Never charge for an unreachable cast, a
-- disabled support unit or a group that no longer has wounded infantry.
function rts.aid(g, player, action, skill, frame)
    local p = player.slot
    if action.slot ~= p or action.id ~= skill.button + p or not action.x
        or frame < player.ready or g.gas(p) < skill.cost then return 0 end
    local support = g.nearby(action.x, action.y, skill.range, p, skill.support)
    local found = false
    for i = 1, min(#support, 32) do
        local u = g.unit(support[i])
        if u and not u.disabled then found = true break end
    end
    if not found then return 0 end
    local targets = g.nearby(action.x, action.y, skill.radius, p, skill.trooper)
    local healed = 0
    for i = 1, min(#targets, 64) do
        local u = g.unit(targets[i])
        if u and u.hp < u.max_hp and g.set_hp(u.id, min(u.hp + skill.hp, u.max_hp)) then
            healed = healed + 1
            if healed == 12 then break end
        end
    end
    if healed > 0 then
        g.set_gas(p, g.gas(p) - skill.cost)
        player.ready = frame + skill.cooldown
        player.x, player.y, player.mark = action.x, action.y, frame + 36
    end
    return healed
end

-- One reinforcement per interval, only while the production building
-- exists. Leave a blocked exit alone. Creation still depends on the engine.
function rts.reinforce(g, factory, army)
    if factory.disabled or #g.units(factory.slot, army.kind) >= army.limit then return end
    local map = g.map()
    for i = -2, 2 do
        local x, y = factory.x + i * 48, factory.y + 160
        if x >= 32 and x < map.width - 32 and y < map.height - 32
            and g.walkable(x, y) and #g.nearby(x, y, 32) == 0 then
            return g.create(factory.slot, army.kind, x, y)
        end
    end
end

-- Order only the formation near the factory. Units already away on a raid
-- keep their orders. The reserve stays to fire on approaching attackers.
function rts.raid(g, factory, target, army, strength)
    if factory.disabled then return 0 end
    local ids = g.nearby(factory.x, factory.y, army.radius, factory.slot, army.kind)
    local sent = 0
    for i = 1, min(#ids, 32) do
        if i <= army.reserve then
            g.order(ids[i], "hold")
        elseif g.order(ids[i], "attack_move", target.x, target.y) then
            sent = sent + 1
            if sent == strength then break end
        end
    end
    return sent
end

return rts
