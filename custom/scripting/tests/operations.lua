-- C01 on the isolated long-running exercise. Expose the checks as ordinary
-- synchronized counters, so an author can use the standard playtest report.
local mover, actor, request, spawned, initial, old_kills
local checks, appearance, last_x, target = 0, 0, 0, 0
return function(f, g, ui)
    local info = g.info()
    local slots = info.humans
    local p = slots[1]
    if f == 2 then
        actor = g.units(p, 0)[1]
        mover = g.units(6, 37)[1]
        if not actor or not mover then return end
        local u = g.unit(mover)
        local m = g.map()
        last_x, old_kills, initial = u.x, g.unit(actor).kills, g.deaths(6, 37)
        if m.width == 2048 and m.height == 2048 and g.walkable(u.x,u.y)
            and g.allied(p,slots[2]) and not g.allied(p,6) and u.hp256 > 0 then checks=checks|1 end
        if g.order(mover,"move",1104,1520) then checks=checks|2 end
    end
    if not mover then return end
    if f == 25 then
        if g.unit(mover).x < last_x then checks=checks|4 end
        if g.order(mover,"attack",actor) then checks=checks|8 end
    end
    if f >= 26 and f <= 45 then
        local u = g.unit(mover)
        if u and u.target == actor then checks=checks|16 end
    end
    if f == 46 then
        g.order(mover,"stop")
        g.move_to(mover,1000,1100)
        g.set_energy(actor,53)
        g.set_facing(actor,96)
        g.set_layer(actor,12)
        g.set_lift(actor,14)
    end
    if f == 47 then
        local u, a = g.unit(mover), g.unit(actor)
        if abs(u.x-1000)<=8 and abs(u.y-1100)<=8 then checks=checks|32 end
        if a.layer==12 then appearance=appearance|1 end
        if a.lift==14 then appearance=appearance|2 end
        if a.energy==53 then appearance=appearance|4 end
        if a.facing==96 then appearance=appearance|8 end
    end
    if f == 60 then request=g.create(p,1,480,640) end
    if f == 76 and request then
        spawned=g.units(p,1)[1]
        if spawned then
            checks=checks|64
            g.remove(spawned)
        end
    end
    if f == 102 then
        if spawned and not g.unit(spawned) and g.deaths(p,1)==0 then checks=checks|128 end
        g.kill(mover,actor)
    end
    if f == 190 then
        if not g.unit(mover) and g.deaths(6,37)==initial+1 then checks=checks|256 end
        if g.unit(actor).kills==old_kills+1 then checks=checks|512 end
    end
    if f >= 200 then
        g.set_minerals(p,checks)
        g.set_minerals(slots[2],appearance)
        g.set_gas(p,g.deaths(6,37)-initial)
        g.set_gas(slots[2],g.unit(actor).kills-old_kills)
    end
    if g.unit(mover) then
        local a,b=g.unit(actor),g.unit(mover)
        ui.world.line(a.x,a.y,12,b.x,b.y,12,2,0x67ebceff)
    end
end
