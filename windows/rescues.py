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
    elif mission == "P01" and case == "story-antioch":
        # Reach the rescuable hero and let record 2 give each commander
        # their own base. The two base warnings are separate scenes.
        step("contact", 18, [own(2, 77), own(first, 65), own(second, 65), switch(0, False)],
             protect(18, 230), move(second, 65, 1))
        step("settlements", 18, [own(18, 77), own(first, 154), own(second, 154),
             own(first, 64, 3), own(second, 64, 3)], protect(18, 229))
        # The attack orders in record 14 can still be inbound at 35s.
        # Repel only attackers inside the settlement at each build step.
        # Let records 4, 7 and 8 check the original locations themselves.
        clear = action(23, player=19, unit=230, location=6)
        step("defended", 35, [switch(0), own(18, 77), own(18, 64, 6)], clear)
        step("gateway", 70, [switch(0), bring(18, 160, 7), own(18, 64, 6)], clear)
        step("probes", 70, [switch(0), own(18, 77), bring(18, 160, 7),
             condition(3, 19, 229, 0, op=1, location=6)], add(first, 64, 3))
        # Location 4 is occupied by the first player's pylon. Use the
        # open ground between the Nexuses and verify the actual cannon.
        step("cannon", 100, [own(18, 64, 7), condition(3, 18, 156, 0, op=1, location=5)],
             clear, add(second, 162, 10))
        step("built", 100, [bring(second, 162, 10), bring(18, 160, 7)], clear)
        # After the speeches the AI can rebuild with the surviving drones.
        # Clear each faction separately and verify both structure counts
        # together before accepting the closing transmission.
        step("first-front", 130, [own(18, 162), own(0, 231), own(6, 231)], remove(0, 229))
        step("second-front", 145, [absent(0, 231), own(6, 231), own(18, 77)], remove(6, 229))
        step("both-bases", 145, [absent(0, 231), absent(6, 231), own(18, 77)])
    elif mission == "BP01" and case in ("story-shuttle", "story-allies"):
        if case == "story-allies":
            step("outpost", 18, [own(first, 75), own(second, 65), bring(5, 68, 166),
                 bring(5, 67, 167), switch(37, False)], protect(18, 230), move(second, 65, 24))
            step("allies", 18, [own(first, 68), own(second, 67, 2), switch(37, False)])
            step("gate-orders", 18, [switch(37), switch(43, False)])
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
        # In two runs P2 had two probes at frame 589 and only three when
        # P5 had all four. Keep the first drop safe and move it off the
        # landing pad. The scenario must still supply all eight workers.
        step("transport", 20, [switch(3), own(2, 69)],
             action(23, player=5, unit=229, location=30))
        step("first-workers", 20, [own(first, 64, 2), condition(15, first, 64, 0, op=10)],
             protect(first, 64), action(39, player=first, unit=64, location=3, amount=2, op=0))
        step("first-delivery", 20, [own(first, 64, 4)], protect(first, 64))
        step("workers", 20, [switch(5), own(first, 64, 4), own(second, 64, 4)],
             protect(18, 230))
        step("leader", 20, [switch(6), own(18, 51), own(6, 128), switch(7, False)],
             protect(18, 51), add(first, 154))
        # The exposed Nexus fell at game second 107, before the planned
        # reunion. Keep it alive on the crystal route. On the other route
        # let the enemy take it after the original base-loss rule is armed.
        step("production", 20, [switch(99), own(first, 154), switch(7, False)],
             *([] if case == "story-loss" else [protect(first, 154)]))
        if case == "story-loss":
            step("exposed-base", 80, [own(18, 51), own(first, 154), switch(99), switch(7, False)])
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
