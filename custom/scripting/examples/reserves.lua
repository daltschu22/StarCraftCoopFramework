-- C01 records a supply cache. Later missions distribute it to both humans,
-- even if their physical slots have changed. Map triggers decide victory.
local applied = false
return function(frame, game, ui)
    local info = game.info()
    local amount = game.saved("stock") or 0
    local open = game.saved("open") == true and game.saved("depot") == "North"
    if not applied and frame >= 96 then
        if info.mission == "C01" then
            game.save("stock", info.difficulty == "easy" and 25 or 10)
            game.save("depot", "North")
            game.save("open", true)
        elseif open then
            for i = 1, #info.humans do
                local slot = info.humans[i]
                game.set_minerals(slot, game.minerals(slot) + amount)
            end
            game.save("stock", 0)
            game.save("open", false)
        end
        applied = true
    end
    ui.rect(475, 90, 330, 66, 0x101d2df0)
    ui.text(490, 104, 20, 0xf0f6ffff, "Reserves at start   " .. amount)
    ui.line(490, 143, 790, 143, 4, open and 0x55e8ccff or 0x35465aff)
end
