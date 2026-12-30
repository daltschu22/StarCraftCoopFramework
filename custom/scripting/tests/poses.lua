-- A 58-frame pose, followed by a normal walk. A game-initiated
-- animation can interrupt the pose. Restore it only when necessary.
local actor, x, success, count, resumed, walked, failed = nil,nil,false,0,false,false,false
return function(f,g,ui)
    if f==2 then actor=g.units(1,0)[1] end
    if not actor then return end
    local a=g.unit(actor)
    if not a then return end
    ui.text(38,72,20,0xffffffff,"Animation exercise")
    if f==12 then
        x=a.x
        success = g.play(actor,11)
        if g.play(actor,27,65534) then failed=true end
    elseif f>=13 and f<=70 then
        if a.animation==11 then count=count+1 end
        if f==70 then
            resumed=g.play(actor,12) and g.order(actor,"move",600,448)
        elseif a.animation~=11 then
            g.play(actor,11)
        end
    end
    if f>80 and a.x>x+8 then walked=true end
    if f>=180 then
        g.set_minerals(1, count)
        g.set_minerals(2, (success and 1 or 0) + (resumed and 2 or 0) + (walked and 4 or 0))
        g.set_gas(1,failed and 1 or 0)
        g.set_gas(2,a.animation)
    end
end
