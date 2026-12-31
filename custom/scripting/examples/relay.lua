-- Two commanders defend a relay. Reserve switches 1, 2 and 256.
-- The map arms the relay with 256 and acknowledges switch 1 by setting 2.
local pause = 13
local target, release, acknowledged
local sent = {}
return function(frame, game, ui)
    if not release and game.switch(256) then
        local area = game.location(1)
        local x = (area.left + area.right) // 2
        local y = (area.top + area.bottom) // 2
        local hits = game.hits(0)
        for i = 1, #hits do
            local h = hits[i]
            if h.source_slot == 1 and h.target_slot == 6 and h.target and not h.fatal then
                local guards = game.nearby(x, y, 160, 6, 37)
                for j = 1, #guards do
                    local id = guards[j]
                    local u = game.unit(id)
                    if id == h.target and u and not u.disabled and game.set_stun(id, 4) then
                        target, release = id, frame + pause
                        game.set_switch(1, true)
                        game.log("Relay interrupted")
                        break
                    end
                end
            end
            if release then break end
        end
    elseif frame == release then
        if game.unit(target) and game.set_stun(target, 0) then
            game.log("Guard recovered")
        end
    end
    if not acknowledged and game.switch(2) then
        acknowledged = true
        game.log("Relay acknowledged")
    end
    local actions = game.actions()
    for i = 1, #actions do
        local a = actions[i]
        local p = a.slot
        if (p == 1 or p == 2) and a.id == 100 + p and not sent[p] then
            local other = 3 - p
            local gas = game.gas(other)
            if gas <= 4294967270 then
                game.set_gas(other, gas + 25)
                sent[p] = true
                game.log("Supply sent by P" .. p)
            end
        end
    end
    ui.rect(28, 84, 540, 112, 0x091923ee)
    ui.image("operator.png", 36, 92, 96, 96, 4, 1, (frame // 6) % 4, 0xffffffff)
    ui.text(150, 100, 16, 0x67f5d6ff, "SIGNAL   /   RELAY CONTROL")
    local line = "Hold the relay. Send gas to your partner."
    if release then
        line = frame < release and "Guard stunned. Move in!" or "Stun expired. Cover your partner."
    end
    ui.text_box(150, 132, 392, 19, 0xf5f9ffff, line, "left")
    for p = 1, 2 do
        local x = 28 + (p - 1) * 276
        if sent[p] then
            ui.text(x, 220, 18, 0x67f5d6ff, "P" .. p .. " sent 25 gas")
        else
            ui.button(100 + p, "P" .. p .. "   Send 25 gas", x, 206, 264, 48, p)
        end
    end
end
