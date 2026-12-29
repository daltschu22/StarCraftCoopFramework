"""Protect or lose an objective, with the mission setting each rescue flag."""
from journey import bring, condition, countdown, own, switch


def rescue(mission, case, first, second, step, action, move, add, timer):
    def protect(player, unit):
        return action(43, player=player, unit=unit, location=64, op=4)

    def absent(player, unit):
        return condition(2, player, unit, 0, op=10)

    def remove(player, unit):
        return action(24, player=player, unit=unit)

    def destroy(player, unit):
        return action(22, player=player, unit=unit)

    if mission == "Z04" and case in ("story-hatch", "story-loss"):
        # The same missing chrysalis should mean failure before hatching
        # and normal progress after the original emergence sequence.
        step("countdown", 8, [switch(0), own(first, 150), condition(1, amount=575), countdown(595)])
        step("guard", 45, [own(first, 150), switch(0), condition(1, amount=510),
                            countdown(580), absent(first, 51), own(2, 106)],
             destroy(first, 150) if case == "story-loss" else timer(40))
        if case == "story-hatch":
            step("last-warning", 45, [own(first, 150), switch(0), countdown(30)])
            step("emerged", 45, [absent(first, 150), switch(0, False), own(first, 51), countdown(0)],
                 protect(first, 51))
            step("counterattack", 192, [own(first, 51), own(2, 106), switch(0, False)], remove(2, 106))
    elif mission == "BP01" and case == "story-shuttle":
        step("leader", 22, [own(first, 75), own(second, 65), switch(43, False), switch(44, False)],
             protect(18, 230), move(first, 75, 22))
        step("entry", 22, [bring(first, 75, 22), switch(44, False)])
        step("evacuation", 22, [switch(42), switch(43), switch(45, False)])
        step("arrival", 22, [switch(44), bring(first, 19, 153), own(first, 78)])
    elif mission == "BP04" and case in ("story-crystal", "story-loss"):
        # Wait for both drops, the enemy casualties and the return trip.
        # The map must supply the workers, the rescued leader and the flag
        # that arms the base loss condition.
        step("landing", 20, [switch(2), own(first, 83, 2), own(second, 83, 2),
                              own(first, 66, 2), own(second, 66, 2), own(5, 231, 2)],
             protect(18, 230))
        # Record 8 reads combat deaths. Sending both squads through the
        # base lets the engine count the buildings they actually destroy.
        step("engage", 20, [switch(4, False), bring(5, 231, 30, 2)],
             action(46, player=first, unit=230, location=64, amount=10, op=2),
             action(46, player=second, unit=230, location=64, amount=10, op=2))
        step("two-buildings", 20, [condition(15, 5, 231, 2), switch(4)])
        step("transport", 20, [switch(3), own(2, 69)])
        step("workers", 20, [switch(5), own(first, 64, 4), own(second, 64, 4)],
             protect(18, 230))
        step("leader", 20, [switch(6), own(18, 51), own(6, 128), switch(7, False)],
             protect(18, 51), add(first, 154))
        step("production", 20, [switch(99), own(first, 154), switch(7, False)])
        if case == "story-loss":
            step("lost-base", 100, [own(18, 51), own(18, 231), switch(99)], remove(18, 231))
        else:
            step("crystal", 100, [own(6, 128), own(18, 51), switch(7, False)], move(6, 128, 35))
            step("waiting", 100, [bring(17, 128, 35), switch(7, False)])
            step("reunion", 119, [bring(17, 128, 35), switch(7, False)], move(18, 51, 35))
            step("recovered", 119, [switch(7)])
    elif mission == "BP07" and case == "story-escape":
        step("three-sites", 46, [switch(0), own(7, 79, 3), own(first, 154), own(second, 154)],
             protect(18, 231))
        for i, (zone, flag) in enumerate([(4, 251), (8, 252), (9, 10)]):
            step("target-" + str(zone), 55 + 30 * i, [bring(7, 79, zone), switch(flag, False)],
                 action(23, player=7, unit=79, location=zone, op=1))
            step("cleared-" + str(zone), 0, [switch(flag)])
        step("return", 0, [switch(12), bring(7, 79, 15)])
        step("transport", 0, [switch(18), switch(11, False)])
        step("reinforcements", 0, [switch(11), own(3, 42, 2)])
        step("encounter", 0, [switch(15), switch(20, False), bring(7, 79, 22)], destroy(7, 79))
        step("retreat", 0, [switch(19), switch(20), own(3, 42)])
        step("departed", 0, [switch(255), absent(3, 51), own(3, 42)])
    else:
        raise ValueError("Unknown rescue exercise")
