"""Expansion campaigns with no injected mission flags or terminal actions."""
from journey import bring, condition, countdown, own, switch


def stronghold(mission, case, first, second, step, action, move, timer):
    def protect(player, unit):
        return action(43, player=player, unit=unit, location=64, op=4)

    def remove(player, unit):
        return action(24, player=player, unit=unit)

    def score(n):
        return condition(21, second, amount=n, op=10, switch=7)

    if mission == "BZ01" and case in ("story-hives", "story-loss"):
        step("guards", 20, [own(1, 133, 7), own(first, 53), own(second, 53),
                            switch(253, False), switch(254, False), score(0)],
             protect(18, 53), *([] if case == "story-loss" else [protect(1, 133)]))
        if case == "story-loss":
            # Trigger the first attack and let the mission remove the
            # building's invulnerability. Secure it, then bring the enemy
            # squad in for a combat loss that record 77 can actually count.
            step("alarm", 24, [bring(1, 133, 3), own(4, 39, 4)], move(first, 53, 36))
            step("approach", 24, [switch(10), bring(1, 133, 3)], move(first, 53, 4))
            step("claimed", 24, [bring(second, 133, 3), score(1), switch(253, False)],
                 move(first, 53, 36), action(39, player=4, unit=39, location=64, amount=23, op=0))
            step("assault", 24, [bring(second, 133, 3), bring(4, 39, 23)],
                 action(46, player=4, unit=39, location=64, amount=3, op=2))
            step("casualty", 24, [condition(15, second, 133, 1), switch(254, False)])
        else:
            sites = [(4, 3, second), (5, 6, first), (7, 8, second), (9, 10, first),
                     (11, 12, second), (15, 16, first), (84, 85, first)]
            for i, (zone, hive, recipient) in enumerate(sites):
                who = first if i % 2 == 0 else second
                step("visit-" + str(i + 1), 27 + i * 27, [own(who, 53), score(i), bring(1, 133, hive),
                     switch(254, False)], move(who, 53, zone))
                # The mission drops invulnerability as each site comes
                # under attack. Protect a hive only after its ownership and
                # score change are confirmed. The loss route stays exposed.
                step("secured-" + str(i + 1), 0, [score(i + 1), bring(recipient, 133, hive),
                     condition(2, 18, 133, i + 1, op=10)], protect(recipient, 133))
            step("seventh", 190, [own(18, 133, 7), score(7), switch(254, False)], move(first, 53, 85))
            step("reinforcements", 0, [switch(50), switch(19)])
            # Record 71 creates burrowed units, then sets switch 55 and
            # orders them OUT of zone 215. Verify the live attack in the
            # larger defense area used by record 1. Give the defenders
            # detection and let the game resolve the fight before victory.
            step("last-wave", 0, [switch(55), own(18, 133, 7), switch(254, False),
                 bring(19, 230, 85)],
                 *(action(44, player=first, unit=42, location=zone, op=1)
                   for zone in (84, 85, 215, 216)),
                 action(44, player=first, unit=43, location=85, op=24),
                 protect(first, 42), protect(first, 43),
                 action(46, player=19, unit=230, location=85, amount=84, op=2),
                 action(46, player=first, unit=43, location=64, amount=84, op=2))
            # Isolated enemies can stay outside the defenders' reach.
            # After the original attack, replace the remaining attackers
            # with a final squad next to the hive. The area must still be
            # contested until the defenders finish the fight.
            step("last-stand", 265, [switch(55), own(18, 133, 7), switch(254, False),
                 bring(19, 230, 85), own(first, 43, 10)],
                 remove(19, 230), action(44, player=4, unit=39, location=84, op=3),
                 action(44, player=second, unit=43, location=84, op=12), protect(second, 43),
                 action(46, player=first, unit=43, location=64, amount=84, op=2))
    elif mission == "BZ05" and case in ("story-revenge", "story-loss"):
        step("bases", 20, [switch(50), switch(99), own(first, 131), own(second, 131),
                           own(first, 41), own(second, 41)], protect(18, 231))
        step("ambush", 20, [own(first, 103, 2), own(second, 103, 2), switch(0),
                            condition(1, amount=80), countdown(180)])
        if case == "story-loss":
            step("overrun", 70, [switch(99), switch(101, False), own(18, 231)], remove(18, 231))
        else:
            step("wait", 70, [switch(1, False), condition(1, amount=10)], timer(8))
            step("enemy-leaders", 0, [switch(51), switch(3), own(2, 29), own(2, 78)])
            step("first-leader", 105, [switch(51), own(2, 29), own(2, 78)], remove(2, 29))
            step("second-leader", 185, [own(2, 78), switch(101, False)], remove(2, 78))
            step("last-bases", 265, [own(20, 231), own(19, 231), switch(101, False)],
                 remove(20, 231), remove(19, 231))
            step("recovered", 265, [switch(101)])
    elif mission == "BZ08" and case == "story-templar":
        # Without a templar in the target area, the first structure must
        # regenerate. Bring a rescued templar to the original second attempt.
        # The four rescuable templars join the players at their bases
        # during the opening. Verify the transfer, then use those units.
        step("unguarded", 23, [own(4, 148), own(18, 61, 4), switch(1, False),
             condition(3, 18, 61, 0, location=24, op=10)], protect(18, 231), remove(4, 148))
        # Keep the rescued squad at the site across two separate trigger
        # passes. The original regenerates the target if everyone leaves.
        step("returned", 42, [bring(4, 148, 23), switch(1, False)],
             protect(18, 61), action(39, player=18, unit=61, amount=24, location=64, op=0),
             action(46, player=18, unit=61, location=64, amount=24, op=0))
        step("rescued", 45, [bring(18, 61, 24), own(4, 148), switch(1, False)],
             action(22, player=4, unit=148), action(46, player=18, unit=61, location=64, amount=24, op=0))
        step("engaged", 42, [switch(1), switch(2)])
        step("second-form", 42, [switch(4), own(4, 201)])
        step("transport", 42, [switch(3), own(2, 75), own(4, 201)], remove(4, 201))
        step("handoff", 42, [switch(51), own(0, 51), own(0, 74)])
        # Record 31 orders the two actors to the meeting point. Leave
        # the final removal to record 33 so a stalled scene cannot pass.
        step("encounter", 42, [switch(55), own(0, 74), own(2, 75)])
    elif mission == "BZbonus" and case in ("story-signals", "story-loss"):
        step("ship", 0, [switch(1)])
        step("landing", 0, [switch(2), own(first, 66), own(second, 66)])
        step("rescue", 0, [switch(3), own(17, 75)], protect(18, 230), move(first, 66, 47))
        step("leader", 0, [own(18, 75), switch(3)], protect(18, 75))
        if case == "story-loss":
            step("lost", 92, [own(18, 75), switch(3)], action(22, player=18, unit=75))
        else:
            for i in range(1, 5):
                step("zone-" + str(i), 48 + i * 56, [own(18, 75), bring(17, 196, i)], move(18, 75, i))
                if i != 4:
                    step("signal-" + str(i), 0, [bring(18, 75, i), condition(3, 17, 196, 0,
                         op=10, location=i)])
    else:
        raise ValueError("Unknown stronghold exercise")
