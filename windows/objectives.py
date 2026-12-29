"""Multi-stage checks for missions whose short ending tests seed a flag.

Each step can alter unit positions or the combat situation on a disposable
copy. Only original records may set or clear any of the mission's switches.
"""
import struct
from journey import bring, condition, countdown, own, switch
from scenario import actions, sections, triggers


def objectives(mission, case, data, first, second, step, action, move, timer):
    def protect(player, unit):
        return action(43, player=player, unit=unit, location=64, op=4)

    def none(player, unit):
        return condition(2, player, unit, 0, op=10)

    def remove(player, unit):
        return action(24, player=player, unit=unit)

    def destroy(player, unit):
        return action(22, player=player, unit=unit)

    if mission == "Z06" and case == "story-duel":
        # The opponent is a hallucination. Neither Bring nor Command counts
        # it. Verify the creation action and both property bits in the map.
        spawn = next(actions(list(triggers(data))[4]))
        properties = dict(sections(data))[b"UPRP"]
        valid, status = struct.unpack_from("<H12xH", properties)
        if (spawn[0] != 1 or spawn[4:8] != (2, 1, 79, 11) or spawn[9] & 2
                or not valid & status & 8):
            raise ValueError("Expected Z06's original hallucination at the duel site")
        step("two-zones", 38, [own(first, 51), bring(19, 229, 4), bring(19, 229, 5),
                               switch(0, False), switch(1, False)], remove(1, 229), protect(first, 51))
        step("outpost", 38, [switch(0), switch(1, False), none(17, 79)])
        step("challenge", 92, [switch(0), own(first, 51), switch(1, False)], move(first, 51, 1))
        step("illusion", 92, [bring(first, 51, 1), switch(1), none(17, 79)])
        step("aftermath", 114, [own(first, 51), switch(1), none(17, 79)])
    elif mission == "P07" and case in ("story-retreat", "story-stagger", "story-early", "story-fallen"):
        # The two normal runs use the same inputs on the original and the
        # corrected scenario. Also try clearing during the introduction.
        first_attack, holding, last = (16, 20, 24) if case == "story-early" else (35, 52, 72)
        if case == "story-early":
            # At this point both AIs can immediately rebuild. In a separate
            # run, P1 controlled another Nexus at frame 2246 after losing
            # both. Isolate the early retreat from that economic response.
            step("builders", 8, [own(0, 64), own(4, 64), own(18, 154, 3)], remove(18, 64))
        step("leaders", first_attack, [own(20, 75), own(20, 78), own(20, 79), own(0, 154, 2),
                             own(4, 154), switch(0, False)], remove(0, 154))
        step("holding", holding, [none(0, 154), own(4, 154), switch(0, False), switch(4, False)])
        if case == "story-fallen":
            step("lost-leader", last, [own(20, 78), own(4, 154), switch(0, False)], destroy(20, 78))
        else:
            remaining = [none(18, 64), none(0, 154)] if case == "story-early" else []
            step("last-nexus", last, [own(4, 154), switch(0, False), *remaining], remove(4, 154))
            step("departure", last, [none(18, 154), switch(0), switch(4, False)])
    elif mission == "P08" and case in ("story-fallen", "story-council"):
        # The original opening sets switch 13 after the loss check. The
        # second leader is spawned and then rescued near one of the bases.
        step("rescue", 15, [switch(13), own(18, 78), own(18, 28), own(0, 168), switch(9, False)])
        if case == "story-fallen":
            step("lost-leader", 55, [switch(13), own(18, 28), own(18, 78), own(0, 168)],
                 destroy(18, 78))
        else:
            step("council", 55, [switch(13), own(18, 28), own(18, 78), own(0, 168)], destroy(0, 168))
            step("arrival", 55, [none(0, 168), switch(9), own(17, 79), switch(10, False)])
            step("support", 55, [switch(10), switch(47), own(17, 75), switch(46, False)])
    elif mission == "P09" and case in ("story-east", "story-west"):
        # First let a cerebrate regenerate with no leader at its site.
        # Then take the required leader to each in turn. The alternate
        # run visits the two sites in the opposite order.
        order = [(6, 1, 0), (5, 2, 1)]
        if case == "story-west":
            order.reverse()
        owner, zone, flag = order[0]
        step("without-leader", 24, [own(first, 75), own(second, 78), own(owner, 151),
                                    switch(flag, False)], protect(first, 75), destroy(owner, 151))
        # P5 checks the empty site before P8 can run the regeneration record.
        # Verify the replacement at its actual site, including ownership.
        step("empty", 24, [condition(3, 17, 151, 0, op=1, location=zone),
                           switch(0, False), switch(1, False)])
        step("returned", 45, [bring(17, 151, zone), switch(flag, False)])
        step("regenerated", 45, [bring(owner, 151, zone), switch(0, False), switch(1, False)])
        for i, (owner, zone, flag) in enumerate(order):
            when = 60 + 40 * i
            step("approach-" + str(zone), when, [own(owner, 151), own(first, 75),
                                                 switch(flag, False)], move(first, 75, zone))
            # Destruction is processed between trigger passes. Keep the
            # leader moving to the site instead of chasing a nearby enemy.
            step("strike-" + str(zone), when, [bring(first, 75, zone), bring(owner, 151, zone),
                                               switch(flag, False)], destroy(owner, 151),
                 action(46, player=first, unit=75, location=64, amount=zone, op=0))
            if not i:
                step("first-secured", when, [switch(flag), switch(1 - flag, False), none(owner, 151)])
    elif mission == "BZ07" and case in ("story-beacons", "story-backtrack"):
        order = range(1, 6) if case == "story-beacons" else range(5, 0, -1)
        step("control", 12, [own(first, 104), own(1, 194, 5), none(first, 194)],
             protect(first, 104), protect(18, 231))
        for i, zone in enumerate(order):
            when = 24 + 20 * i
            step("visit-" + str(zone), when, [switch(zone - 1, False), bring(1, 194, zone),
                                              switch(7, False)], move(first, 104, zone))
            step("activated-" + str(zone), when, [switch(zone - 1), bring(first, 194, zone),
                                                  own(first, 194, i + 1)])
        step("sequence", 104, [switch(7), own(first, 194, 5), switch(5, False)])
        step("countdown", 104, [switch(5), switch(6), condition(1, amount=1), countdown(5)])
    elif mission == "BP08" and case in ("story-ritual", "story-collapse", "story-vigil"):
        step("two-leaders", 18, [own(first, 88), own(second, 75), own(6, 175), switch(3, False)],
             protect(first, 88), protect(second, 75), protect(18, 231), move(first, 88, 7))
        step("first-arrival", 18, [switch(0), switch(1, False), switch(3, False), none(first, 88)])
        step("second-arrival", 36, [own(second, 75), switch(2, False)], move(second, 75, 7))
        step("both-arrived", 36, [switch(0), switch(1), none(second, 75)])
        step("temple", 36, [switch(2), own(first, 175), condition(1, amount=840), countdown(900)],
             protect(first, 175))
        if case == "story-collapse":
            step("temple-lost", 85, [own(first, 175), switch(9, False), countdown(890)], remove(first, 175))
        else:
            for i, boundary in enumerate([750, 600, 450, 300, 120, 60, 0]):
                step("approach-" + str(boundary), 80 + 18 * i, [switch(2), own(first, 175),
                     condition(1, amount=boundary + 6), switch(9, False)],
                     *([] if case == "story-vigil" else [timer(boundary + 4)]))
                if boundary:
                    step("wave-" + str(boundary), 0, [countdown(boundary), own(first, 175)])
            step("survived", 0, [switch(253), countdown(0), own(first, 175)])
    elif mission == "BZ10" and case in ("story-terran", "story-protoss"):
        # Leave all units and defensive buildings standing. Only remove
        # the listed production structures, one opponent at a time.
        step("three-fronts", 18, [own(0, 106), own(1, 154), own(6, 106),
                                  switch(255, False)], protect(18, 231))
        fronts = [(0, (106, 111, 113, 114), 0), (1, (154, 155, 160, 167), 1),
                  (6, (106, 111, 113, 114), 2)]
        if case == "story-protoss":
            fronts = [fronts[1], fronts[2], fronts[0]]
        for i, (owner, units, flag) in enumerate(fronts):
            when = 32 + i * 60
            step("production-" + str(owner + 1), when, [own(owner, units[0]), switch(flag, False),
                 switch(255, False)], *(remove(owner, u) for u in units))
            step("defeated-" + str(owner + 1), when, [switch(flag), switch(flag + 3, False)])
            if i != 2:
                step("response-" + str(owner + 1), when, [switch(flag + 3), switch(255, False)])
    else:
        raise ValueError("Unknown mission objective exercise")
