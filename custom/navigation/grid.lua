-- Incremental ground-route planner for a single squad. All internal distances are
-- in 8 px minitiles. A position is the top left of a square footprint.
local grid = {}
local pitch, ids, ties = 2048, 4194304, 4096
local directions = {1, -1, pitch, -pitch}

-- Test every minitile touched by the rectangle, including partial tiles.
-- Optional map-author barriers use [left, top, right, bottom) in pixels.
local function free(g, p, x, y, w, h)
    if x < 0 or y < 0 or x + w > p.w or y + h > p.h then return false end
    for i = 1, #p.barriers do
        local b = p.barriers[i]
        if x * 8 < b[3] and (x + w) * 8 > b[1] and y * 8 < b[4] and (y + h) * 8 > b[2] then
            return false
        end
    end
    local query = g.walkable
    for row = y, y + h - 1 do
        local py = row * 8 + 4
        for col = x, x + w - 1 do
            if not query(col * 8 + 4, py) then return false end
        end
    end
    return true
end

local function anchor(px, n)
    return (px - n * 4 + 4) // 8
end

local function at(g, p, x, y)
    local r = p.n * 4
    local l, t = (x - r) // 8, (y - r) // 8
    return free(g, p, l, t, (x + r + 7) // 8 - l, (y + r + 7) // 8 - t)
end

-- Intersect the straight segment with grid boundaries. At an exact corner
-- check both possible neighbors before crossing, so two touching cliffs
-- never count as a passage. Save the cursor between calls on large maps.
local function line(x, y, tx, ty)
    return {x=x, y=y, tx=tx, ty=ty, sx=tx >= x and 1 or -1, sy=ty >= y and 1 or -1,
            dx=abs(tx-x), dy=abs(ty-y), ix=1, iy=1}
end

local function advance(g, p, l, limit)
    local n = p.n
    for i = 1, limit do
        local x, y = l.x, l.y
        if x == l.tx and y == l.ty then return true end
        local a, b = l.ix * l.dy, l.iy * l.dx
        local col, row = l.sx > 0 and x+n or x-1, l.sy > 0 and y+n or y-1
        if a <= b then
            if not free(g, p, col, y, 1, n) then return false end
            l.x, l.ix = x + l.sx, l.ix + 2
        end
        if a >= b then
            if not free(g, p, x, row, n, 1) then return false end
            l.y, l.iy = y + l.sy, l.iy + 2
        end
        if a == b and not free(g, p, col, row, 1, 1) then return false end
    end
    return nil
end

function grid.ahead(g, p, u, point)
    local l = line(anchor(u.x, p.n), anchor(u.y, p.n), anchor(point.x, p.n), anchor(point.y, p.n))
    return advance(g, p, l, 12) ~= false
end

-- Numeric min heap. Ties favor lower remaining distance then stable cell ID.
-- Weighted A* trades optimal length for fewer expansions on open stretches.
local function push(p, id, x, y, cost, parent)
    local h = abs(p.tx-x) + abs(p.ty-y)
    local rank = ((cost + 2*h) * ties + h) * ids + id
    local heap = p.heap
    local i = #heap + 1
    while i > 1 and heap[i // 2] > rank do
        heap[i] = heap[i // 2]
        i = i // 2
    end
    heap[i] = rank
    p.cost[id], p.parent[id] = cost, parent
    p.pushes = p.pushes + 1
end

local function pop(heap)
    local top, last = heap[1], heap[#heap]
    heap[#heap] = nil
    if #heap > 0 then
        local i = 1
        while i * 2 <= #heap do
            local j = i * 2
            if j < #heap and heap[j+1] < heap[j] then j = j + 1 end
            if last <= heap[j] then break end
            heap[i], i = heap[j], j
        end
        heap[i] = last
    end
    return top % ids
end

local function search(p, stride)
    p.phase, p.stride = "search", stride
    p.heap, p.cost, p.parent, p.pushes = {}, {}, {}, 0
    push(p, p.start, p.start % pitch, p.start // pitch, 1, nil)
end

local function expand(g, p, id)
    local cost = p.cost[id]
    if cost < 0 then return end -- stale heap entry after an improvement
    p.cost[id] = -cost
    local x, y, n = id % pitch, id // pitch, p.n
    for i = 1, 4 do
        local d = directions[i]
        local delta = i <= 2 and p.tx - x or p.ty - y
        local step = p.stride
        if delta * d > 0 then step = min(step, abs(delta)) end
        local other = id + d * step
        if not p.cost[other] or cost + step < p.cost[other] then
            -- Scan the entire newly occupied strip. Never jump a thin wall.
            local clear
            if i <= 2 then
                clear = free(g, p, d > 0 and x+n or x-step, y, step, n)
            else
                clear = free(g, p, x, d > 0 and y+n or y-step, n, step)
            end
            if clear then push(p, other, other % pitch, other // pitch, cost + step, id) end
        end
    end
end

local function finish(p, result)
    p.heap, p.cost, p.parent, p.cursor = nil, nil, nil, nil
    p.phase = result
end

-- Build the path backwards. Only bends and the exact player target become
-- orders. The next waypoint is the last point in the list.
local function trace(p)
    for i = 1, 96 do
        local id = p.trace
        if id == p.start then return finish(p, "ready") end
        local parent = p.parent[id]
        local d = parent - id
        local heading = (abs(d) >= pitch and pitch or 1) * (d < 0 and -1 or 1)
        if p.heading and p.heading ~= heading then
            if #p.path >= 256 then return finish(p, "limit") end
            p.path[#p.path+1] = {x=(id % pitch)*8 + p.n*4, y=(id // pitch)*8 + p.n*4}
        end
        p.heading, p.trace = heading, parent
    end
end

function grid.plan(g, x, y, tx, ty, width, barriers)
    if (width ~= 8 and width ~= 16 and width ~= 24 and width ~= 32) or (barriers and #barriers > 5) then
        return {phase="invalid-size"}
    end
    local map, n = g.map(), width // 8
    local sx, sy = anchor(x, n), anchor(y, n)
    local p = {w=map.width // 8, h=map.height // 8, n=n, barriers=barriers or {},
               tx=anchor(tx,n), ty=anchor(ty,n), start=sy*pitch + sx, phase="direct",
               path={{x=tx, y=ty}}, expanded=0}
    if not at(g, p, tx, ty) then p.phase = "goal-blocked"
    elseif not at(g, p, x, y) then p.phase = "start-blocked"
    else p.cursor = line(sx, sy, p.tx, p.ty) end
    return p
end

-- Call once per simulation tick. Retry a blocked coarse grid on the 8 px
-- grid. Report exhausted work separately from a proven disconnected grid.
function grid.step(g, p)
    if p.phase == "direct" then
        local clear = advance(g, p, p.cursor, 80 // (1 + #p.barriers // 2))
        if clear then finish(p, "ready")
        elseif clear == false then search(p, 4) end
    elseif p.phase == "search" then
        for i = 1, 12 do
            if p.pushes >= 8192 or #p.heap == 0 then
                if p.stride > 1 then search(p, 1)
                else finish(p, #p.heap == 0 and "disconnected" or "limit") end
                break
            end
            local id = pop(p.heap)
            p.expanded = p.expanded + 1
            if id == p.ty * pitch + p.tx then
                p.phase, p.trace = "trace", id
                break
            end
            expand(g, p, id)
        end
    elseif p.phase == "trace" then
        trace(p)
    end
    return p.phase
end

return grid
