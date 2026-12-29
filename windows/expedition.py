"""Terran expansion handoffs with the original landing, losses and cutscenes."""
from journey import bring, condition, own, switch


def expedition(mission, case, first, second, step, action, move):
    def protect(player, unit):
        return action(43, player=player, unit=unit, location=64, op=4)

    def remove(player, unit):
        return action(24, player=player, unit=unit)

    if mission == "BT03" and case in ("story-pass", "story-loss"):
        step("deployment", 20, [switch(0), switch(2)])
        step("command", 20, [switch(1), own(first, 106), own(second, 106),
                             own(first, 7, 4), own(second, 7, 4)], protect(18, 231))
        if case == "story-loss":
            step("overrun", 60, [switch(1), own(18, 231), switch(5, False)], remove(18, 231))
        else:
            step("pickup", 65, [switch(0), own(first, 7), own(17, 99)], move(first, 7, 13))
            step("escort", 80, [own(18, 99), own(17, 133, 4), switch(5, False)],
                 protect(18, 99), move(18, 99, 5))
            step("too-soon", 80, [bring(18, 99, 5), own(17, 133, 4), switch(5, False)])
            step("turned-back", 80, [bring(18, 99, 25), switch(5, False)])
            for i, player in enumerate([0, 3, 4, 5]):
                step("hive-" + str(i + 1), 118 + i * 16, [own(player, 133), own(18, 99),
                     switch(5, False)], remove(player, 133))
            step("open", 182, [condition(2, 17, 133, 0, op=10), switch(5, False)], move(18, 99, 5))
            step("route", 182, [switch(5)])
    elif mission in ("BT05a", "BT05b") and case == "story-escape":
        # The variants use different switch numbers and duplicate the long
        # scene for the two commanders. Follow the retreat on both maps.
        flag = 49 if mission == "BT05a" else 9
        step("opposition", 35, [own(first, 106), own(second, 106), own(7, 106), switch(flag, False)],
             remove(7, 106))
        step("departure", 35, [switch(flag), own(7, 29), switch(flag + 1, False)])
        step("intercept", 35, [own(2, 12), own(7, 29), switch(flag + 1, False)])
        step("rescue", 35, [own(5, 28), own(7, 29), switch(flag + 1, False)])
        step("handoff", 35, [switch(flag + 1), own(1, 71, 10)])
        step("withdrawal", 35, [switch(flag + 2)])
    elif mission == "BT06" and case in ("story-ferry", "story-loss", "story-stranded"):
        # Prove the base transfers independently of the flag used for
        # defeat. Never set that flag from the test driver.
        step("transfer", 22, [own(first, 106), own(second, 106)])
        step("workers", 22, [own(first, 7, 3), own(second, 7, 3)], protect(18, 231))
        step("airlift", 22, [own(first, 11), own(second, 11)])
        if case != "story-ferry":
            step("first-base", 95, [own(first, 106), own(second, 106)], remove(first, 231))
            step("last-base", 115, [condition(2, first, 231, 0, op=10), own(second, 106),
                 own(7, 106), switch(7, False)], remove(second, 231))
            if case == "story-stranded":
                # Original rule 23 watches Force 4. Keep both players without
                # buildings for 40s, then give only P3 a Command Center.
                step("wrong-force", 155, [condition(2, 18, 231, 0, op=10),
                     condition(2, 21, 231, 0, op=10), switch(3, False)],
                     action(44, player=2, unit=106, location=101, op=1))
        else:
            step("base", 115, [switch(3), own(7, 106), own(18, 231), switch(7, False)], remove(7, 106))
        if case == "story-ferry":
            step("transport", 115, [bring(7, 11, 3), switch(7, False)])
            step("escape", 115, [switch(7), switch(8), own(7, 11)])
    elif mission == "BT08" and case in ("story-medics", "story-cleared", "story-flank"):
        step("both-squads", 23, [own(first, 34, 2), own(second, 34, 2), own(7, 194, 4),
                                 switch(7, False)], protect(18, 34), protect(18, 231))
        start = 30
        if case == "story-flank":
            # During combat P5 should still inherit P1's surviving defenses.
            step("first-cerebrate", 30, [own(0, 151), own(0, 144, 40), switch(1, False)],
                 action(22, player=0, unit=151))
            step("inherited", 31, [switch(1), own(4, 144, 100), own(5, 151), switch(7, False)])
            start = 54
        elif case == "story-cleared":
            # A methodical assault destroys the three cerebrates before the
            # medics arrive. Let each original defeat rule run in sequence.
            for slot, flag in [(0, 1), (5, 2), (4, 18)]:
                step("cerebrate-" + str(slot + 1), start, [own(slot, 151), switch(flag, False)],
                     action(22, player=slot, unit=151))
                step("fallen-" + str(slot + 1), start, [switch(flag), switch(7, False)])
                start += 24
        for n, zone in enumerate((14, 13, 16, 17)):
            player = first if n % 2 == 0 else second
            remaining = 2 - n // 2
            step("medic-" + str(n + 1), start + n * 24,
                 [switch(253 - n, False), own(player, 34, remaining), bring(7, 194, zone),
                  switch(7, False)], move(player, 34, zone))
            step("active-" + str(n + 1), 0, [switch(253 - n), bring(second, 194, zone),
                 condition(2, player, 34, remaining - 1, op=10), own(second, 194, n + 1)])
        step("captured", 0, [switch(7), own(18, 194, 4)])
        step("signal", 0, [switch(8), switch(249)])
        step("reinforcements", 0, [switch(11), own(3, 42)])
        step("meeting", 0, [switch(12), own(7, 99)])
        step("agreement", 0, [switch(13), own(3, 51), own(7, 99)])
        step("retreat", 0, [switch(14), switch(19)])
        step("exit", 0, [switch(255), switch(17, False)])
    else:
        raise ValueError("Unknown expedition exercise")
