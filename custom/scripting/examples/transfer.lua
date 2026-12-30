-- P1 and P2 may each spend 50 minerals once to send their partner 25 gas.
-- The engine supplies the sender's real map slot on both PCs.
local sent = {}
return function(frame, game, ui)
    local actions = game.actions()
    for i = 1, #actions do
        local a = actions[i]
        local p = a.slot
        if (p == 1 or p == 2) and a.id == 100 + p and not sent[p] then
            local ally = 3 - p
            local balance = game.minerals(p)
            if balance >= 50 and game.gas(ally) <= 4294967270 then
                game.set_minerals(p, balance - 50)
                game.set_gas(ally, game.gas(ally) + 25)
                sent[p] = true
            end
        end
    end
    ui.rect(44, 268, 480, 116, 0x081722ee)
    ui.rect(44, 268, 4, 116, 0xfbb756ff)
    ui.text(65, 282, 18, 0xf5f9ffff, "SUPPLY LINK    /    50 minerals for 25 allied gas")
    for p = 1, 2 do
        local x = 66 + 223 * (p - 1)
        if sent[p] then
            ui.text(x, 330, 20, 0x67f5d6ff, "P" .. p .. " sent supplies")
        elseif game.minerals(p) >= 50 then
            ui.button(100 + p, "P" .. p .. "   Send to P" .. (3 - p), x, 318, 210, 46, p)
        else
            ui.text(x, 330, 18, 0xe0b87aff, "P" .. p .. " needs minerals")
        end
    end
end
