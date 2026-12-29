"""Mid-mission paths in the other episodes. No injected story switches.

Only unused proof switches are written by journey.step. All route choices,
cooldowns, warnings and cutscenes come from the original records.
"""
from journey import bring, condition, countdown, own, switch


def story(mission, case, first, second, lead, follow, step, action, move, add, timer):
    if mission == "Z01" and case == "story-development":
        # Both players start with two drones and one overlord. Exercise the
        # tutorial before splitting the building requirements between them.
        step("workers", 25, [own(first, 41, 2), own(second, 41, 2)],
             add(first, 41, 3), add(second, 41, 4))
        step("supply", 55, [switch(0), own(first, 41, 3), own(second, 41, 3)],
             add(first, 42, 3), add(second, 42, 4))
        step("pool-guidance", 55, [switch(2), switch(3), switch(4), switch(5)])
        step("room", 95, [own(first, 42, 2), own(second, 42, 2)],
             action(39, player=first, unit=37, location=64, amount=3))
        step("pool", 95, [own(first, 41, 3)], add(first, 142, 5))
        step("new-orders", 95, [own(first, 142), switch(9), own(5, 231)])
        step("den", 140, [own(first, 142), own(5, 231)], add(second, 135, 6))
        step("both-buildings", 140, [own(first, 142), own(second, 135), own(5, 231)])
        step("outpost", 165, [own(5, 231)], action(22, player=5, unit=231))
    elif mission == "Z02" and case in ("story-recover", "story-expired"):
        # Clear the initial beacon as well as the guard. Let the original
        # warning set its own 120-second clock. The other path brings help.
        step("contact", 18, [bring(0, 53, 3, 3), bring(0, 53, 6, 3)], move(second, 43, 3))
        step("reinforcements", 18, [own(first, 53, 3), own(second, 53, 3)])
        step("unguarded", 44, [switch(0, False), bring(first, 194, 4)],
             action(24, player=first, unit=194),
             action(39, player=first, location=4, amount=3, unit=229, op=0))
        step("warning", 44, [switch(0), switch(1), condition(1, amount=100), countdown(120)])
        if case == "story-expired":
            step("last-seconds", 70, [switch(0), countdown(5), switch(1)])
        else:
            step("relief", 55, [switch(0), countdown(95), condition(1, amount=50)], move(second, 43, 4))
            step("reset", 55, [switch(0, False), countdown(0), bring(second, 43, 4)])
            step("cooldown", 80, [switch(1, False), bring(second, 43, 4), own(11, 216)],
                 action(48, player=11, amount=first, unit=216, location=64))
            step("cargo", 90, [own(first, 216), switch(0, False)], move(first, 216, 1))
    elif mission == "P05" and case in ("story-rescue-first", "story-rescue-second"):
        zone = 4 if lead == first else 5
        step("scout", 23, [switch(0, False), own(18, 79), own(lead, 69)],
             action(43, player=lead, unit=69, location=64, op=4), move(lead, 69, zone))
        step("warning", 23, [switch(0)])
        step("enemy-arrival", 45, [switch(4), own(18, 79)],
             action(43, player=18, unit=79, location=64, op=4),
             action(43, player=18, unit=65, location=64, op=4))
        # Clear the units guarding the extraction pad first. Otherwise the
        # lone hero can pursue the defenders outside the pad before escort.
        step("landing-zone", 68, [own(second, 79), own(3, 230)],
             action(24, player=3, unit=229))
        step("hero-alone", 80, [condition(3, 18, 65, 0, op=1, location=2)], move(second, 79, 20))
        step("on-pad", 80, [bring(second, 79, 2)])
        step("one-escort", 95, [bring(18, 79, 2)], move(lead, 65, 21))
        step("waiting", 100, [bring(lead, 65, 2), condition(3, 18, 65, 1, op=10, location=2)])
        step("second-escort", 120, [bring(18, 79, 2), bring(lead, 65, 2)], move(follow, 65, 22))
    elif mission == "BP06" and case in ("story-drone-first", "story-probe-first",
                                       "story-remission", "story-revival"):
        # The drone condition names P2, who has probes. Test whether the
        # actual P4 drone picks up the crystal and fires the fallback.
        drone = case in ("story-drone-first", "story-revival")
        player, worker = (second, 41) if drone else (first, 64)
        if case in ("story-remission", "story-revival"):
            # The solo alternative ending became a temporary reprieve. Let
            # the mission replace the Overmind, change ownership of the
            # opposing armies and, on the second path, recover naturally.
            step("overmind", 20, [bring(4, 148, 1), bring(0, 129, 8), switch(251, False),
                 switch(2, False)], action(43, player=18, unit=229, location=64, op=4),
                 action(22, player=4, unit=148))
            step("remission", 20, [bring(4, 201, 11), switch(4), switch(251),
                 switch(252), switch(253), own(6, 230), own(7, 229), switch(2, False)])
            step("window", 46, [bring(4, 201, 11), switch(249), switch(254),
                 bring(0, 129, 8), switch(1, False), switch(2, False)])
            if case == "story-revival":
                step("revived", 46, [bring(4, 148, 1), switch(4, False), switch(249, False),
                     switch(251, False), switch(252, False), switch(253, False), own(4, 230),
                     own(5, 229), switch(2, False)])
                step("counterattack", 122, [bring(4, 148, 1), switch(250, False),
                     switch(2, False), bring(0, 129, 8)])
        step("beacon", 20, [own(first, 64, 4), own(second, 41, 4), bring(0, 129, 8),
                            switch(1, False), switch(2, False)],
             action(43, player=18, unit=230, location=64, op=4), move(player, worker, 8))
        step("drone" if drone else "probe", 20, [bring(player, worker, 8), bring(0, 129, 8)])
        if drone:
            step("crystal-gone", 20, [bring(second, 41, 8), condition(3, 0, 129, 0, op=1, location=8),
                                      switch(1, False), switch(2, False)])
        step("activated", 20, [switch(1), switch(2)])
    elif mission == "BP05" and case in ("story-sectors", "story-reverse"):
        # Clear each generator in a different order. Let the original rules
        # transfer the turrets, score each sector, and reinforce both sides.
        sites = list(enumerate((12, 18, 34, 38, 39), 1))
        if case == "story-reverse":
            sites.reverse()
        step("team", 18, [own(18, 88), own(7, 200, 5), switch(255, False)])
        for index, (sector, zone) in enumerate(sites):
            when = 25 + index * 40
            step("generator-" + str(sector), when,
                 [switch(sector, False), switch(255, False), bring(7, 200, zone)],
                 action(23, player=7, unit=200, location=zone, op=1))
            if index < 4:
                step("secured-" + str(sector), when, [switch(sector), switch(255, False),
                     condition(21, player=7, amount=index + 1, switch=7),
                     condition(3, 7, 200, 0, op=1, location=zone)])
    elif mission == "BT07" and case in ("story-reactor", "story-meltdown"):
        # The humans are Force 3. Wait for the opening skirmish to hand
        # over the squad. The original game handles the assassination and
        # the new objectives. Only the timeout case shortens the clock.
        step("squad", 35, [switch(22), switch(41), own(first, 0), own(second, 0), own(second, 99)],
             action(43, player=20, unit=230, location=64, op=4), move(first, 0, 6))
        step("first-beacon", 60, [switch(60), switch(99), bring(first, 0, 6)], move(second, 0, 56))
        step("second-beacon", 90, [switch(100), bring(second, 0, 56)], move(first, 0, 90))
        # The marine can walk off the small beacon during the transmission.
        # Prove entry immediately and then wait for the original orders,
        # combat and security triggers to clear the room.
        step("at-lab", 90, [bring(first, 0, 90), bring(1, 15, 232, 3)])
        step("civilians", 110, [switch(54), switch(101), switch(24)])
        step("lab-access", 135, [switch(55), switch(56), switch(61), switch(41),
             condition(3, 1, 15, 0, op=10, location=232)], move(second, 0, 116))
        step("at-security", 135, [bring(second, 0, 116)])
        # Aim at the map's own order destinations inside the larger
        # regions. Their geometric centers fall on decorative terrain.
        step("security", 170, [switch(35)], move(first, 0, 124))
        step("at-gate", 170, [bring(first, 0, 122)])
        step("second-gate", 185, [switch(36)], move(second, 0, 251))
        step("at-prison", 185, [bring(second, 0, 146)])
        step("released", 195, [switch(38)], move(first, 0, 193))
        step("encounter", 210, [switch(39), own(second, 99), own(7, 100), switch(41)],
             move(second, 99, 86))
        step("contact", 210, [switch(42), switch(23), switch(255, False)])
        step("handoff", 210, [switch(47), switch(41, False)])
        step("assassination", 210, [switch(48), switch(33), condition(2, 7, 100, 0, op=1)])
        step("new-orders", 210, [switch(49), switch(46), switch(103), condition(1, amount=800)],
             *([timer(15)] if case == "story-meltdown" else [move(second, 0, 252)]))
        if case == "story-meltdown":
            step("last-seconds", 210, [switch(49), countdown(6), switch(255, False)])
        else:
            step("at-defense", 210, [bring(second, 0, 252), switch(49)])
            step("attack", 210, [switch(52), switch(49)], move(first, 0, 215))
            step("unlocked", 210, [condition(3, 17, 195, 0, op=1, location=215), switch(49)])
            # Crossing the last beacon immediately preempts record 198
            # on both players. Give its two waits time to finish first.
            step("reactor", 210, [switch(49), switch(255, False), countdown(800),
                                  condition(1, amount=700)], move(second, 0, 43))
    elif mission == "BT04" and case in ("story-labs", "story-silos"):
        # Work through the targets separately. The last remaining target is
        # left standing for 20 seconds after the other flags have been set.
        labs = case == "story-labs"
        unit, zone, marker, total = (118, 52, 8, 4) if labs else (108, 46, 2, 6)
        step("identified", 20, [switch(1), switch(0, False),
                                *[bring(17, unit, zone + n) for n in range(total)]])
        for n in range(total):
            when = 30 + n * 12 + (12 if n == total - 1 else 0)
            step("target-" + str(n + 1), when,
                 [switch(0, False), switch(marker + n, False), bring(17, unit, zone + n)],
                 action(23, player=17, unit=unit, location=zone + n, op=1))
            step("flag-" + str(marker + n), when, [switch(marker + n)])
    elif mission == "BZ02" and case in ("story-carrier", "story-together", "story-after",
                                       "story-overrun", "story-delayed"):
        # Let the opening battle and off-race delivery play without inputs.
        # The SCV must pick up the emitter and reach the drone pen itself.
        step("evacuation", 0, [switch(5), switch(7), switch(12, False)])
        step("delivery", 0, [switch(12), switch(18), own(second, 7), switch(20, False),
                             own(5, 41, 2), own(19, 190)])
        step("carrier", 0, [bring(18, 217, 89), bring(second, 7, 89)],
             action(43, player=second, unit=7, location=64, op=4),
             action(46, player=second, unit=7, location=64, amount=130, op=0))
        step("drones", 0, [own(first, 41), own(second, 41), bring(18, 217, 130)])
        step("resources", 0, [switch(20), condition(4, first, amount=850),
                              condition(4, second, amount=850)], move(second, 7, 131))
        step("zerglings", 0, [own(first, 37, 2), own(second, 37, 2)], move(second, 7, 132))
        step("reinforced", 0, [own(first, 37, 4), own(second, 37, 4)], move(second, 7, 97))
        step("hunters", 0, [own(first, 53, 2), own(second, 53, 2)], move(second, 7, 96))
        step("devourers", 0, [own(first, 54, 2), own(second, 54, 2)], move(second, 7, 104))
        step("second-pack", 0, [own(first, 53, 4), own(second, 53, 4)], move(second, 7, 100))
        late = case in ("story-after", "story-delayed")
        step("last-pen", 235 if late else 0, [own(second, 48), own(19, 190), switch(20)],
             action(24, player=18, unit=229) if case == "story-overrun" else action(22, player=19, unit=190))
    elif mission == "BZ09" and case in ("story-bonus", "story-finale", "story-timeout", "story-300", "story-299"):
        # Destroy the defending base to start the cutscene and release the
        # prisoner. Only the mission can set its choice and final switches.
        late = case in ("story-finale", "story-299")
        expire = case == "story-timeout"
        # The original extraction pauses the mission clock 31 game seconds
        # after this sample. The mission itself owns both sides of the cutoff.
        clock = {"story-300": 331, "story-299": 330, "story-timeout": 10, "story-finale": 315}.get(case)
        step("clock", 18, [switch(0), switch(1), switch(2, False), switch(8, False),
                           condition(1, amount=1750), own(1, 231), own(7, 168)],
             *([timer(clock)] if clock else []))
        if expire:
            step("too-late", 20, [switch(8), switch(2, False), countdown(6), own(1, 231)])
        else:
            step("last-base", 48, [switch(8, case == "story-finale"), switch(2, False), own(7, 168), own(1, 231)],
                 action(24, player=1, unit=231))
            step("extraction", 48, [switch(2), switch(6), own(2, 69), own(7, 168)])
            step("shuttle", 48, [switch(53), own(7, 168)])
            step("prison", 48, [switch(50), switch(4, False), own(7, 168)],
                 action(24, player=7, unit=168))
            step("choice", 48, [switch(51), switch(4), switch(7), switch(8, late)])
    else:
        raise ValueError("Unknown campaign journey")
