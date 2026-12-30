-- The second human picks a map point. Both players get the same order.
-- A map can use the same point for a spell, objective, or rally marker.
local x,y,delivered,chosen
return function(frame, game, ui)
    local humans = game.info().humans
    local pilot = humans[2] or humans[1]
    ui.target_button(54, "Mark point", 505, 88, 200, 44, pilot)
    local action = game.actions()[1]
    if action and action.slot == pilot and action.id == 54 then
        x,y,delivered = action.x,action.y,frame
        local selected=game.selected(pilot)
        chosen=selected[1]
        for i=1,#selected do
            local unit=game.unit(selected[i])
            if unit and unit.slot==pilot then
                game.order(unit.id, "move", x, y)
            end
        end
    end
    if x then
        ui.world.fog(false)
        ui.world.circle(x,y,0,28,3,0x51f8bdff)
        ui.world.text(x,y,38,17,0xffffffff,"Rally")
        -- Test counters are visible to the packaged playtest command.
        game.set_minerals(humans[1],x)
        game.set_gas(humans[1],y)
        if humans[2] then
            game.set_minerals(pilot,delivered)
            game.set_gas(pilot,chosen or 0)
        end
    end
end
