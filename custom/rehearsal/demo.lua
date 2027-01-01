-- Offline solo demonstrator. This adapter supplies a local list to one
-- imported Lua function. It never sends a click or a game network command.
local tape, scene, stopped, last
local cursor, buttons = 1, {}

return function(frame, game, ui)
    local info = game.info()
    local text, rect, only, log = ui.text, ui.rect, ui.only, game.log
    local function label(status)
        only(nil)
        rect(22, 66, 466, 46, 0x081724f0)
        text(38, 79, 16, 0x78ebd6ff, "SOLO REPLAY   /   TEST ONLY   /   " .. status)
    end
    local function halt(reason)
        stopped = reason
        label(reason)
        log("Replay stopped " .. reason)
    end
    if stopped then return label(stopped) end
    if not info.solo or #info.humans ~= 1 or info.resumed then return halt("Solo only") end
    if not tape then
        tape = game.data("replay.json")
        local size = game.map()
        if info.mission ~= "C01" or info.difficulty ~= "regular" or info.humans[1] ~= tape.slot
            or size.width ~= tape.width or size.height ~= tape.height then
            return halt("Map mismatch")
        end
        scene = import("scene")
    end
    local action = tape.actions[cursor]
    if action and action.frame < frame then return halt("Missed event") end
    if frame > tape.last then return label("Complete") end
    if action and action.frame == frame then
        local button = buttons[action.id]
        if not button or action.issued < button.since or button.target ~= (action.x ~= nil)
            or action.slot ~= tape.slot or action.issued >= frame or frame - action.issued > 240
            or (last and last >= action.issued) then
            return halt("Button unavailable")
        end
        last = action.issued
        cursor = cursor + 1
        log("Replay input P" .. action.slot .. " button " .. action.id)
    else
        action = nil
    end

    -- Never give the script the tape or a reference to a queued delivery.
    game.data = nil
    game.actions = function()
        if not action then return {} end
        return {{slot=action.slot, id=action.id, issued=action.issued, x=action.x, y=action.y}}
    end
    local current, owner = {}, nil
    ui.only = function(p)
        owner = p
        only(p)
    end
    local function collect(target)
        return function(id, name, x, y, width, height, p)
            local slot = p or owner
            if slot and slot ~= tape.slot then return end
            local prior = buttons[id]
            local since = prior and prior.target == target and prior.slot == slot and prior.since or frame
            current[id] = {since=since, target=target, slot=slot}
        end
    end
    -- Capture eligibility locally, without registering interactive controls.
    ui.button = collect(false)
    if ui.target_button then ui.target_button = collect(true) end
    scene(frame, game, ui)
    buttons = current
    label("Frame " .. frame .. "   /   " .. (cursor - 1) .. " of " .. #tape.actions)
end
