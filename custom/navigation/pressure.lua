-- A pacing policy for scripted computer waves, independent of routing.
-- The roster and damage feed are pressure indicators. Lua has no free
-- sprite, image or projectile counter. Never use local rendering for orders.
local pressure = {}

function pressure.new()
    return {resume=0, sample=0, nextSpawn=0, nextBatch=0, sent=0, skipped=0,
            dropped=0, peakHits=0, markers={}, markerCount=0}
end

local function computer(g, slot)
    local humans = g.info().humans
    for i = 1, #humans do if slot == humans[i] then return false end end
    return slot >= 1 and slot <= 8 and slot % 1 == 0
end

local function valid(g, x, y)
    local map = g.map()
    return x >= 0 and y >= 0 and x < map.width and y < map.height
        and x % 1 == 0 and y % 1 == 0 and g.walkable(x, y)
end

-- Capture the original handles in deterministic order. Replacements and
-- later reinforcements wait for the next wave. Never commandeer a human.
function pressure.wave(s, g, slot, kind, x, y)
    if s.wave or not computer(g, slot) or kind < 0 or kind > 227 or kind % 1 ~= 0
        or not valid(g, x, y) then return false end
    local ids = g.units(slot, kind)
    if #ids == 0 then return false end
    s.wave = {ids=ids, slot=slot, kind=kind, x=x, y=y, index=1}
    return true
end

local function dispatch(s, frame, g)
    local w = s.wave
    if not w or frame < s.resume or frame < s.nextBatch then return end
    if not g.walkable(w.x, w.y) then
        s.skipped = s.skipped + #w.ids - w.index + 1
        s.wave = nil
        return
    end
    local count = s.crowded and 4 or 8
    s.nextBatch = frame + (s.crowded and 12 or 6)
    for i = w.index, min(w.index + count - 1, #w.ids) do
        local u = g.unit(w.ids[i])
        if u and u.slot == w.slot and u.type == w.kind and not u.building and not u.invincible
            and not u.target and g.order(u.id, "attack_move", w.x, w.y) then
            s.sent = s.sent + 1
        else
            s.skipped = s.skipped + 1
        end
        w.index = i + 1
    end
    if w.index > #w.ids then s.wave = nil end
end

-- At most eight short-lived hit markers, scoped to the target owner.
-- Coalesce repeat hits. No dummy units, effect sprites or new bullets.
local function effects(s, frame, g, ui, hits)
    for i = 1, #s.markers do
        local m = s.markers[i]
        if frame >= m.untilFrame then m.id = nil end
    end
    for i = 1, min(32, #hits) do
        local h = hits[i]
        if h.target and not h.fatal then
            local index
            for k = 1, 8 do
                local m = s.markers[k]
                if not m or not m.id then index = index or k
                elseif m.id == h.target then index = k; break end
            end
            if index then s.markers[index] = {id=h.target, slot=h.target_slot, untilFrame=frame+8} end
        end
    end
    for i = 1, #s.markers do
        local m = s.markers[i]
        local u = m.id and g.unit(m.id)
        if u and u.slot == m.slot then
            ui.only(u.slot)
            ui.world.circle(u.x, u.y, 0, 26 - (m.untilFrame - frame), 2, 0xffcc70cc)
            ui.only(nil)
            s.markerCount = s.markerCount + 1
        end
    end
end

-- Call once before requesting reinforcements. Pass nil instead of ui to
-- disable markers. The policy never depends on a locally drawn effect.
function pressure.tick(s, frame, g, ui)
    if frame == s.frame then return end
    s.frame, s.markerCount = frame, 0
    if frame >= s.sample then
        s.count, s.sample = #g.units(), frame + 24
        s.crowded = s.count >= 2800
    end
    local lost = g.hits_dropped()
    local hits = lost == 0 and g.hits() or nil
    local count = hits and #hits or (512 + lost)
    s.dropped, s.peakHits = s.dropped + lost, max(s.peakHits, count)
    if count >= 128 then s.resume = frame + 24 end
    if ui and not s.crowded and frame >= s.resume then effects(s, frame, g, ui, hits)
    else s.markers = {} end
    dispatch(s, frame, g)
end

-- A single optional ground reinforcement. An accepted creation is still
-- an engine request. Verify actual arrival before crediting production.
function pressure.spawn(s, frame, g, slot, kind, x, y)
    if s.frame ~= frame or frame < s.resume or frame < s.nextSpawn or s.crowded
        or not computer(g, slot) or kind < 0 or kind > 227 or kind % 1 ~= 0
        or not valid(g, x, y) or #g.nearby(x, y, 32) > 0 then return false end
    if not g.create(slot, kind, x, y) then return false end
    -- Reserve even pending requests until the next observed roster sample.
    s.count = s.count + 1
    s.crowded = s.count >= 2800
    s.nextSpawn = frame + 12
    return true
end

return pressure
