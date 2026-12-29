"""Trace the crystal from either commander's worker to the campaign ending."""
from journey import bring, condition, countdown, own, switch


def crystals(mission, case, first, second, step, action, move, add, timer):
    def protect(player, unit):
        return action(43, player=player, unit=unit, location=64, op=4)

    def deliver(player, pickup, target):
        # Only move the worker that reached the pickup. The campaign
        # creates the crystal and must detect it at the delivery point.
        return action(39, player=player, unit=41, location=pickup, amount=target)

    if mission == "Z09" and case in ("story-mine-first", "story-mine-second"):
        lead, flag, other = (first, 0, 255) if case.endswith("first") else (second, 255, 0)
        step("approach", 20, [own(first, 41, 4), own(second, 41, 4),
                              switch(0, False), switch(255, False)],
             protect(18, 229), move(lead, 41, 2))
        step("entered", 20, [bring(lead, 41, 2), switch(0, False), switch(255, False)])
        step("mining", 20, [condition(2, lead, 41, 3, op=10), switch(flag), switch(other, False),
                            condition(1, amount=570), countdown(600)])
        # The mission launches a counterattack at each clock boundary.
        # Observe the opening wave and record the later wave types before
        # allowing the next boundary. Never set a mission switch.
        step("attack", 50, [switch(11), switch(flag), own(6, 65, 3), own(6, 66, 3)], timer(456))
        step("wave-two", 80, [countdown(450), switch(flag), switch(other, False)], timer(306))
        step("wave-three", 110, [countdown(300), own(6, 83), own(6, 68)], timer(156))
        # After the four carriers appear, clear the accumulated attackers
        # at the mine. They killed the returned drone within 25 frames,
        # before the next check. Record 18 still supplies the final wave.
        step("wave-four", 140, [countdown(150), own(6, 72, 4)],
             action(24, player=6, unit=230), timer(6))
        step("returned", 140, [countdown(0), switch(flag), switch(other, False), bring(lead, 41, 3)],
             protect(lead, 41))
        step("delivery", 160, [bring(lead, 41, 3), bring(lead, 219, 3), own(6, 71)],
             deliver(lead, 3, 1))
        step("home", 160, [bring(lead, 41, 1), bring(lead, 219, 1)])
    elif mission == "Z10" and case == "story-temple":
        # Removing the temple in a driver does not award a kill. Give
        # the second commander an assault force and require a combat kill.
        step("assault", 20, [bring(0, 174, 2), own(first, 41, 4), own(second, 41, 4),
                             switch(14, False)],
             add(second, 44, 2, 20), protect(18, 229),
             action(46, player=second, unit=44, location=64, amount=2, op=2))
        step("fighting", 20, [own(second, 44, 8), own(0, 174), switch(14, False)])
        step("temple", 20, [condition(5, second, 174, 1), switch(14),
                            condition(2, 17, 174, 0, op=10)], move(first, 41, 1))
        step("pickup", 20, [bring(first, 41, 1), bring(first, 219, 1)])
        # The two locations are more than 5,000 pixels apart. Delivering
        # on the pickup frame interrupted the second commander's objective
        # before the scene's final wait. Leave time to finish on both sides.
        step("delivery", 115, [bring(first, 41, 1), bring(first, 219, 1)], deliver(first, 1, 2))
        step("ruins", 115, [bring(first, 41, 2), bring(first, 219, 2)])
    else:
        raise ValueError("Unknown crystal journey")
