-- Draw a message for ten seconds at 24 simulation frames per second.
-- The sheet contains four cells, numbered 0 to 3 from left to right.
return function(frame, game, ui)
    if frame >= 240 then return end
    ui.rect(44, 120, 480, 128, 0x081722f0)
    ui.rect(44, 120, 4, 128, 0x6cf5d6ff)
    ui.rect(60, 134, 100, 100, 0x183245ff)
    ui.image("operator.png", 62, 136, 96, 96, 4, 1, (frame // 6) % 4)
    ui.text(178, 135, 15, 0x6cf5d6ff, "RELAY   /   CHANNEL 04")
    ui.text(178, 163, 21, 0xf4f8faff, "Both teams are on frequency.")
    ui.text(178, 190, 21, 0xf4f8faff, "Stand by for the signal.")
    ui.rect(178, 226, 322, 3, 0x284557ff)
    ui.rect(178, 226, (240 - frame) * 322 // 240, 3, 0xfbb756ff)
end
