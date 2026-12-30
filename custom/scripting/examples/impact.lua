-- Only P1's weapon 0 (the standard Marine rifle) staggers an opponent.
-- For a custom cannon, use the weapon ID assigned by the pack.
return function(frame, game, ui)
    local hits = game.hits(0)
    for i = 1, #hits do
        local h = hits[i]
        if h.source_slot == 1 and h.target_slot == 6 and h.target and not h.fatal then
            local u = game.unit(h.target)
            if u and not u.invincible and not u.building and u.stun_ticks == 0 then
                game.stun(h.target, 8)
            end
        end
    end
end
