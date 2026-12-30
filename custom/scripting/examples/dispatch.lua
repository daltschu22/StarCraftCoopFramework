-- A one-time supply grant with a custom progress display.
-- Change the schedule, recipients and layout here, then rebuild the asset.
local due = 96
local amount = 25
local delivered = false

return function(frame, game, ui)
    if not delivered and frame >= due then
        game.set_minerals(1, game.minerals(1) + amount)
        delivered = true
    end

    if frame >= due + 144 then return end
    local title = "Supply shuttle inbound"
    local width = (frame * 300) // due
    if delivered then
        title = "Delivered  +" .. amount .. " minerals to P1"
        width = 300
    end

    ui.rect(474, 96, 332, 64, 0x101d2df0)
    ui.text(490, 107, 20, 0xf0f6ffff, title)
    ui.line(490, 146, 790, 146, 4, 0x35465aff)
    if width > 0 then
        ui.line(490, 146, 490 + width, 146, 4, 0x55e8ccff)
    end
end
