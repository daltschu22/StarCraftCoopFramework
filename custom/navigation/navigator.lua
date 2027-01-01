-- One shared path per local squad. Handles only, never retain game tables.
-- Movement, collisions, combat and the final approach remain native.
local grid = import("grid")
local nav = {}

function nav.new(width)
    return {width=width or 16, active={}, reports={}, cursor=0, gates={}, revision=0}
end

-- Supply synchronized impassable rectangles when a trigger closes or opens
-- a gate. Change the revision only when the rectangles actually change.
function nav.gates(c, boxes)
    if #boxes > 4 then return false end
    local changed = #boxes ~= #c.gates
    local copy = {}
    for i = 1, #boxes do
        local b, old = boxes[i], c.gates[i]
        if #b ~= 4 or b[1] >= b[3] or b[2] >= b[4] then return false end
        copy[i] = {b[1], b[2], b[3], b[4]}
        for k = 1, 4 do
            if not old or b[k] ~= old[k] then changed = true end
        end
    end
    if changed then c.gates, c.revision = copy, c.revision + 1 end
    return true
end

local function eligible(u, slot)
    return u and u.slot == slot and not u.air and not u.building and not u.disabled
        and not u.invincible and u.stun_ticks == 0
end

local function finish(c, job, status)
    job.report.status = status
    c.active[job.slot] = nil
end

local function same(u, member)
    return u.order == member.order and u.target_x == member.x and u.target_y == member.y
end

-- Leave any command the player has issued in the meantime alone.
function nav.cancel(c, g, slot)
    local job = c.active[slot]
    if not job then return end
    for i = 1, #job.members do
        local m = job.members[i]
        local u = g.unit(m.id)
        if not m.done and m.sent and eligible(u, slot) and u.type == m.kind and same(u, m) then
            g.order(u.id, "stop")
        end
    end
    finish(c, job, "cancelled")
end

function nav.send(c, g, slot, ids, x, y, mode)
    mode = mode or "move"
    local map = g.map()
    if mode ~= "move" and mode ~= "attack_move" then return false, "invalid-order" end
    if slot < 1 or slot > 8 or slot % 1 ~= 0 or #ids > 12 then return false, "invalid-group" end
    if x < 0 or y < 0 or x >= map.width or y >= map.height or x % 1 ~= 0 or y % 1 ~= 0 then
        return false, "outside-map"
    end
    local others = 0
    for p = 1, 8 do if p ~= slot and c.active[p] then others = others + 1 end end
    if others >= 2 then return false, "busy" end
    local roster, seen, first = {}, {}, nil
    for i = 1, #ids do
        local u = g.unit(ids[i])
        if eligible(u, slot) and not seen[u.id] then
            if first and distance(first.x, first.y, u.x, u.y) > 192 then return false, "spread" end
            first, seen[u.id] = first or u, true
            roster[#roster+1] = {id=u.id, kind=u.type, order=u.order, x=u.target_x, y=u.target_y}
        end
    end
    if not first then return false, "no-ground-units" end
    local plan = grid.plan(g, first.x, first.y, x, y, c.width, c.gates)
    if plan.phase ~= "direct" then return false, plan.phase end
    local report = {status="planning", count=#roster, arrived=0, released=0, replans=0, orders=0, x=x, y=y}
    c.active[slot] = {slot=slot, members=roster, report=report, plan=plan, mode=mode,
                      revision=c.revision, stalls=0, look=0}
    c.reports[slot] = report
    return true, report
end

local function release(job, m, arrived)
    m.done = true
    local key = arrived and "arrived" or "released"
    job.report[key] = job.report[key] + 1
end

local function retry(c, g, job, stalled)
    local barriers = {}
    for i = 1, #c.gates do barriers[i] = c.gates[i] end
    local leader
    for i = 1, #job.members do
        local m = job.members[i]
        if not m.done then
            local u = g.unit(m.id)
            if not eligible(u, job.slot) or u.type ~= m.kind or not same(u, m) then
                release(job, m, false)
            else
                leader = stalled == m and u or leader or u
                if m.sent then
                    g.order(m.id, "stop")
                    m.sent, m.wait = false, true
                end
            end
        end
    end
    if not leader then return finish(c, job, "released") end
    if job.report.replans >= 8 then return finish(c, job, "limit") end
    if stalled then
        job.stalls = job.stalls + 1
        if job.stalls > 2 then return finish(c, job, "stalled") end
        -- The terrain can be open while a structure or queue blocks progress.
        -- Try routing around the next tile, without treating the lane as lost.
        local dx, dy = stalled.x - leader.x, stalled.y - leader.y
        local d = max(abs(dx), abs(dy))
        if d >= 80 then
            local x, y = leader.x + dx * 48 // d, leader.y + dy * 48 // d
            barriers[#barriers+1] = {x-16, y-16, x+16, y+16}
        end
    end
    local r = job.report
    job.plan = grid.plan(g, leader.x, leader.y, r.x, r.y, c.width, barriers)
    job.revision = c.revision
    r.status, r.replans = "planning", r.replans + 1
end

local function issue(g, job, m, u, frame, index)
    local point = job.plan.path[index]
    if not g.order(m.id, job.mode, point.x, point.y) then return release(job, m, false) end
    m.sent, m.index, m.x, m.y = true, index, point.x, point.y
    m.order = job.mode == "move" and 6 or 14
    m.best, m.progress = distance(u.x, u.y, m.x, m.y), frame
    job.report.orders = job.report.orders + 1
end

local function move(c, g, job, frame)
    local report, check, stalled = job.report, frame >= job.look, nil
    local alive = false
    for i = 1, #job.members do
        local m = job.members[i]
        if not m.done then
            local u = g.unit(m.id)
            if not eligible(u, job.slot) or u.type ~= m.kind then
                release(job, m, false)
            elseif not m.sent then
                -- During a replan our own Stop can settle into a guard order.
                local waiting = m.wait and (u.order == 1 or u.order == 2 or u.order == 3)
                if not same(u, m) and not waiting then release(job, m, false)
                else issue(g, job, m, u, frame, #job.plan.path) end
            elseif job.mode == "attack_move" and u.target then
                m.progress = frame -- do not interrupt a native fight
            else
                local d = distance(u.x, u.y, m.x, m.y)
                local reached = d <= (m.index == 1 and 32 or 16)
                local settled = reached and (u.order == 2 or u.order == 3)
                if not same(u, m) and not settled then
                    release(job, m, false)
                elseif reached then
                    if m.index == 1 then release(job, m, true)
                    else issue(g, job, m, u, frame, m.index - 1) end
                else
                    if d + 8 <= m.best then m.best, m.progress = d, frame end
                    if frame - m.progress >= 96 then stalled = stalled or m end
                    if check then
                        job.look, check = frame + 8, false
                        if not grid.ahead(g, job.plan, u, m) then return retry(c, g, job) end
                    end
                end
            end
            if not m.done then alive = true end
        end
    end
    if not alive then
        finish(c, job, report.released == 0 and "arrived" or report.arrived == 0 and "released" or "partial")
    elseif stalled then
        retry(c, g, job, stalled)
    end
end

-- One squad per call, fair turns for the two commanders. Call once per tick.
function nav.tick(c, frame, g)
    for i = 1, 8 do
        c.cursor = c.cursor % 8 + 1
        local job = c.active[c.cursor]
        if job then
            if c.revision ~= job.revision then retry(c, g, job)
            elseif job.report.status == "moving" then move(c, g, job, frame)
            else
                local phase = grid.step(g, job.plan)
                if phase == "ready" then
                    job.report.status, job.report.points = "moving", #job.plan.path
                elseif phase ~= "search" and phase ~= "direct" and phase ~= "trace" then
                    finish(c, job, phase)
                end
            end
            return
        end
    end
end

return nav
