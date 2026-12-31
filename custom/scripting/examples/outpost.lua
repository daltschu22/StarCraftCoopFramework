-- Dustline Outpost. One courier (type 2) per human. The map listens for
-- switch 1 (both extract) and switch 2 (both couriers down).
local hub = {x=1024,y=1024,r=172,name="Outpost"}
local gate = {x=1024,y=1744,r=144,name="South gate"}
local jobs = {
    {name="Power cell", direction="West", reward=50,
     {x=256,y=1024,r=112,name="Collect the cell",ticks=1}},
    {name="Cold signal", direction="North", reward=75,
     {x=1024,y=272,r=120,name="Hold the uplink",ticks=72}},
    {name="Lost convoy", direction="East", reward=100,
     {x=1632,y=704,r=112,name="Scan the wreck",ticks=24},
     {x=1776,y=1344,r=112,name="Recover the log",ticks=24}}
}
local crew, pending, ended, together = {}, false, false, 0
local teal, gold, white = 0x61edceff, 0xffc26aff, 0xf0f6ffff
local function inside(u,t)
    if not u then return false end
    local dx,dy=u.x-t.x,u.y-t.y
    return dx*dx+dy*dy <= t.r*t.r
end
local function count(c)
    local n = 0
    for j=1,#jobs do if c.done & (1 << (j-1)) ~= 0 then n=n+1 end end
    return n
end
local function available(c,j)
    return c.done & (1 << (j-1)) == 0
end
local function save(g,c)
    g.save(c.key.."done",c.done)
    g.save(c.key.."job",c.job)
    g.save(c.key.."leg",c.leg)
    pending = true
end
local function start(g)
    local info = g.info()
    for i=1,2 do
        local p = info.humans[i]
        local key = "dust"..i.."_"
        local c = {p=p,key=key,base=i*100,done=0,job=0,leg=1,time=0,score=0}
        crew[i] = c
        if info.resumed then
            c.done = g.saved(key.."done") or 0
            c.job = g.saved(key.."job") or 0
            c.leg = g.saved(key.."leg") or 1
            for j=1,#jobs do
                if not available(c,j) then c.score=c.score+jobs[j].reward end
            end
            g.set_minerals(p,c.score)
            g.set_gas(p,count(c))
        end
    end
    g.log("Outpost open")
end
local function go(g,c,t)
    if not c.pilot then return end
    local guard = g.units(c.p,0)
    for i=1,#guard do g.order(guard[i],"attack_move",t.x,t.y) end
    g.order(c.pilot.id,"attack_move",t.x,t.y)
end
local function refresh(f,g,c,i)
    local pilot = g.units(c.p,2)[1]
    c.pilot = pilot and g.unit(pilot)
    local home = inside(c.pilot,hub)
    if home and not c.home and jobs[c.job] and not jobs[c.job][c.leg] then
        g.log("P"..c.p.." at board")
    end
    c.home = home
    if not c.pilot then
        if not c.down then
            c.down=f
            c.leg,c.time=1,0
            save(g,c)
            g.log("P"..c.p.." courier down")
        elseif (f-c.down)%120 == 0 then
            g.create(c.p,2,hub.x+64*(2*i-3),hub.y)
        end
        return
    end
    c.down = nil
    if c.home and f%24 == 0 then
        if c.pilot.hp<c.pilot.max_hp then g.set_hp(pilot,c.pilot.max_hp) end
        local guard = g.units(c.p,0)
        for j=1,#guard do
            local u=g.unit(guard[j])
            if inside(u,hub) and u.hp<u.max_hp then g.set_hp(u.id,u.max_hp) end
        end
    end
    local objective = jobs[c.job] and jobs[c.job][c.leg]
    if not objective then return end
    c.time = inside(c.pilot,objective) and c.time+1 or 0
    if c.time >= objective.ticks then
        c.time,c.leg=0,c.leg+1
        save(g,c)
        if jobs[c.job][c.leg] then
            g.log("P"..c.p.." next waypoint")
        else
            g.log("P"..c.p.." cargo ready")
        end
    end
end
local function act(g,c,id,final)
    if not c.pilot then return end
    local j = id-c.base
    local job = jobs[c.job]
    if final then
        if j==7 then go(g,c,gate) end
    elseif job then
        if j==4 then
            go(g,c,job[c.leg] or hub)
        elseif j==5 and c.home and not job[c.leg] then
            c.done=c.done | (1 << (c.job-1))
            c.score=c.score+job.reward
            c.job,c.leg,c.time=0,1,0
            g.set_minerals(c.p,c.score)
            g.set_gas(c.p,count(c))
            save(g,c)
            g.log("P"..c.p.." delivered "..job.name)
        end
    elseif c.home and jobs[j] and available(c,j) and count(c)<2 then
        c.job,c.leg,c.time=j,1,0
        save(g,c)
        go(g,c,jobs[j][1])
        g.log("P"..c.p.." accepted "..jobs[j].name)
    elseif j==6 and not c.home then
        go(g,c,hub)
    end
end
local function mark(ui,t,color)
    ui.world.circle(t.x,t.y,0,t.r,3,color)
    ui.world.text(t.x,t.y,t.r+14,16,color,t.name)
end
local function draw(ui,c,other,final)
    ui.only(c.p)
    local job = jobs[c.job]
    local ally = jobs[other.job]
    local board = c.home and not job and count(c)<2 and not final
    local x,y = 28,76
    ui.rect(x,y,310,board and 230 or 152,0x0b1725ed)
    ui.rect(x,y,4,board and 230 or 152,teal)
    ui.text(x+16,y+12,15,teal,"DUSTLINE   /   P"..c.p.."    "..count(c).."/2    $"..c.score)
    local status = other.down and "Down" or (ally and ally.name or (other.home and "At base" or "In field"))
    ui.text(x+16,y+39,14,white,"P"..other.p.."   "..count(other).."/2   "..status)
    local function button(n,label,row)
        ui.button(c.base+n,label,x+16,y+98+row*42,278,36,c.p)
    end
    local text, target
    if ended then
        text = ended
    elseif c.down then
        text = "Courier lost. Reinforcements en route."
    elseif final then
        target=gate
        text="Both hold south gate   "..(together*100//96).."%"
        button(7,"Rally at south gate",0)
    elseif job then
        target=job[c.leg] or hub
        if target==hub and c.home then
            text=job.name.."   /   Delivered to base"
            button(5,"Turn in   +$"..job.reward,0)
        elseif target==hub then
            text=job.name.."   /   Cargo secured"
            button(4,"Return to outpost",0)
        else
            text=target.name.."   "..(c.time*100//target.ticks).."%"
            button(4,"Move squad to objective",0)
        end
    elseif count(c)==2 then
        text="Jobs done. Cover your partner."
        if not c.home then button(6,"Return to outpost",0) end
    elseif board then
        text="Choose a job to deploy your squad"
        local row=0
        for j=1,#jobs do
            local q=jobs[j]
            if available(c,j) then
                button(j,q.direction.."   /   "..q.name.."   $"..q.reward,row)
                row=row+1
            end
        end
    else
        text="Return to the board for a job"
        button(6,"Return to outpost",0)
    end
    ui.text(x+16,y+68,15,gold,text)
    ui.world.fog(false)
    mark(ui,hub,teal)
    if c.pilot then
        ui.world.circle(c.pilot.x,c.pilot.y,0,24,2,gold)
        if target then
            if target~=hub then mark(ui,target,gold) end
            ui.world.line(c.pilot.x,c.pilot.y,0,target.x,target.y,0,2,gold)
        end
    end
end
return function(f,g,ui)
    if not crew[1] then start(g) end
    if not ended then
        for i=1,2 do refresh(f,g,crew[i],i) end
        local final = count(crew[1])==2 and count(crew[2])==2
        local actions=g.actions()
        for j=1,#actions do
            local a=actions[j]
            for i=1,2 do
                if a.slot==crew[i].p then act(g,crew[i],a.id,final) end
            end
        end
        for i=1,2 do
            local c=crew[i]
            local need = 3+count(c)
            if c.home and f%36==0 and #g.units(c.p,0)<need then
                g.create(c.p,0,hub.x+104*(2*i-3),hub.y+64)
            end
        end
        if f>48 and crew[1].down and crew[2].down then
            g.set_switch(2,true)
            ended="Both couriers lost"
        elseif final then
            together = inside(crew[1].pilot,gate) and inside(crew[2].pilot,gate) and together+1 or 0
            if together==96 then
                g.set_switch(1,true)
                ended="Extraction complete"
                g.log(ended)
            end
        end
        if pending and not ended and g.checkpoint() then pending=false end
    end
    for i=1,2 do draw(ui,crew[i],crew[3-i],count(crew[1])==2 and count(crew[2])==2) end
    ui.only(nil)
end
