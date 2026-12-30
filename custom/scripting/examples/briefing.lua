-- A card for the first human, a beacon on the map for everyone.
local fade = import("palette")
return function(frame, game, ui)
    local info = game.info()
    if frame == 0 then
        local roles = {}
        for _, slot in ipairs(info.humans) do insert(roles, slot) end
        sort(roles)
        game.log(format("%s %s P%s", info.mission, info.difficulty, concat(roles, "/P")))
    end
    local x, y = 520, 260
    local units = game.units(info.humans[1])
    if #units > 0 then
        local unit = game.unit(units[1])
        x, y = unit.x, unit.y
    end
    local w = ui.world
    w.circle(x, y, 0, 29, 2, 0x78e6d899)
    w.arc(x, y, 0, 36, (frame % 120) * 100 // 120, 3, 0xffbe62ff)
    w.line(x, y, 0, x, y, 68, 1, 0x78e6d8ff)
    w.text(x, y, 82, 14, 0xe1fffcff, "Relay")
    if frame >= 240 then return end
    local a = min(255, frame * 12, (240 - frame) * 12)
    ui.only(info.humans[1])
    ui.anchor("left")
    ui.rect(24, 104, 514, 156, fade(0x091923, a * 95 // 100))
    ui.rect(24, 104, 4, 156, fade(0x6cf5d6, a))
    ui.rect(44, 127, 110, 110, fade(0x183245, a))
    ui.image("operator.png", 46, 129, 106, 106, 4, 1, (frame // 6) % 4, fade(0xffffff, a))
    ui.text(174, 122, 15, fade(0x6cf5d6, a), format("RELAY   /   %s", info.mission))
    ui.text_box(174, 148, 344, 20, fade(0xf4f8fa, a), game.data("dispatch.json")[info.difficulty], "left")
    ui.rect(174, 235, (240 - frame) * 338 // 240, 3, fade(0xffbe62, a))
    ui.only(nil)
end
