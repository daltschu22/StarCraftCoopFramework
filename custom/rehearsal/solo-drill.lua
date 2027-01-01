-- A test-only solo map with one human Barracks, starting funds, open
-- ground to its south, and a switch 251 Victory trigger.
local sent
return function(frame, game, ui)
    local info = game.info()
    if not info.solo then return end
    local p = info.humans[1]
    local hall = game.units(p, 111)[1]
    local marine = game.units(p, 0)[1]
    local a = game.actions()[1]
    if hall and not marine and game.minerals(p) >= 50 then
        ui.button(701, "Deploy Marine", 40, 128, 208, 40, p)
        if a and a.slot == p and a.id == 701 then
            local base = game.unit(hall)
            local x, y = base.x, base.y + 160
            if game.walkable(x, y) and game.create(p, 0, x, y) then
                game.set_minerals(p, game.minerals(p) - 50)
                game.log("Drill deployment requested")
            end
        end
    elseif marine and not sent then
        ui.target_button(702, "Rally Marine", 40, 128, 208, 40, p)
        if a and a.slot == p and a.id == 702 and a.x and game.walkable(a.x, a.y) then
            if game.order(marine, "move", a.x, a.y) then
                sent = frame
                game.log("Drill rally ordered")
            end
        end
    end
    if sent and frame == sent + 240 then
        game.set_switch(251, true)
        game.log("Drill complete")
    end
end
