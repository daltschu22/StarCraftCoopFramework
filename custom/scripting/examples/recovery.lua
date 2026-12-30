-- A scripted interruption lasting 13 frames, independent of status tick phase.
-- This example owns the actor's Maelstrom timer for the whole encounter.
local actor, release
return function(frame, game)
    if frame == 0 then
        actor = game.units(6, 37)[1]
        if actor and game.set_stun(actor, 4) then
            release = frame + 13
        end
    elseif frame == release then
        if game.set_stun(actor, 0) and not game.unit(actor).disabled then
            game.order(actor, "move", 512, 448)
        end
    end
end
