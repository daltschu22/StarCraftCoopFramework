"""Reach the remaining Terran campaign gates from the opening position."""
from journey import bring, condition, own, switch


def terran(mission, case, first, second, step, action, move, add):
    def none(p, unit):
        return condition(2, p, unit, 0, op=10)

    def protect(p, unit):
        return action(43, player=p, unit=unit, location=64, op=4)

    def destroy(p, unit):
        return action(22, player=p, unit=unit)

    def clear_base(p, worker):
        # The second objective can take 20 seconds. A surviving worker
        # can start rebuilding before the map checks both forces together.
        return (action(24, player=p, unit=worker), action(24, player=p, unit=231))

    if mission == "T05" and case == "story-revolt":
        # Rescue the operative, expose the turret position and reach the
        # command center. The map must transfer both colonies itself.
        step("contact", 18, [own(4, 16), own(second, 19), own(second, 0), switch(4, False)],
             move(second, 0, 2))
        step("operative", 18, [own(18, 16), none(18, 106), own(3, 106), own(7, 106)],
             protect(18, 230))
        step("patrol", 65, [own(18, 16), bring(19, 124, 3), switch(0, False)],
             move(18, 16, 3))
        step("turrets", 65, [switch(0), own(18, 16), switch(5, False)])
        step("beacon", 86, [switch(0), switch(4, False), own(18, 16), none(18, 106)],
             move(18, 16, 1))
        step("revolt", 86, [switch(4), switch(5), own(18, 16), own(18, 19)])
        step("colonies", 86, [switch(4, False), switch(5), own(first, 106), own(second, 106),
             own(first, 111), own(second, 111), own(first, 7, 2), own(second, 7, 2)],
             protect(18, 231))
        # A single destruction order left the game running well after
        # both colonies transferred. Stop reconstruction, stage one last
        # enemy turret at the patrol and let both squads fight it. The
        # original elimination rule must stay locked until that turret falls.
        step("counterattack", 200, [own(18, 16), own(second, 19), own(19, 231)],
             action(24, player=19, unit=7), action(24, player=19, unit=231),
             add(6, 124, 3), protect(6, 124))
        step("last-turret", 205, [none(19, 7), own(18, 16), own(second, 19),
             condition(2, 19, 231, 1, op=10), bring(6, 124, 3)],
             action(43, player=6, unit=124, location=3, op=5),
             add(first, 0, 3, 8), add(second, 0, 3, 8), protect(18, 0))
    elif mission == "T06" and case == "story-flotilla":
        # A single dropship and the hero must not start the evacuation.
        step("signal", 16, [own(18, 19), none(18, 106), own(17, 126), switch(255, False)],
             move(18, 19, 13))
        step("bases", 16, [switch(255), own(first, 106), own(second, 106),
             own(first, 111), own(second, 111)], protect(18, 229))
        step("waves", 32, [switch(10), switch(2), own(17, 126), own(18, 19)],
             add(second, 11, 2))
        step("first-ship", 45, [bring(second, 11, 2), none(first, 11), own(17, 126)],
             protect(second, 11), move(18, 19, 2))
        step("too-few", 55, [bring(18, 19, 2), condition(3, 18, 11, 1, op=10, location=2)])
        step("second-ship", 75, [bring(18, 19, 2), bring(second, 11, 2), switch(255)],
             add(first, 11, 2))
        step("flotilla", 75, [bring(first, 11, 2), bring(second, 11, 2), bring(18, 19, 2)])
    elif mission == "T08" and case == "story-landing":
        # The computer brings both sets of production buildings and
        # dropships. Neither commander receives an artificial starting base.
        step("approach", 1, [own(3, 11, 2), own(3, 106, 2), none(18, 7), switch(4, False)])
        step("landed", 1, [switch(5), own(first, 106), own(second, 106), own(first, 114),
             own(second, 114), own(first, 116), own(second, 116)])
        step("workers", 1, [switch(4), own(first, 7, 3), own(second, 7, 3),
             own(first, 0, 5), own(second, 0, 5), own(17, 29)], protect(18, 229))
        step("reinforcements", 1, [own(first, 8, 2), own(second, 8, 2), own(17, 29),
             condition(15, 5, 230, 2)])
        step("first-target", 184, [switch(1), own(4, 106), own(5, 106)], *clear_base(4, 7))
        step("second-target", 204, [none(4, 7), none(4, 231), own(5, 106), own(17, 29)], *clear_base(5, 7))
    elif mission == "T09" and case == "story-swarm":
        # Only the two opposing Protoss forces are targets. The allied
        # base has to survive the opening and the final waves.
        step("guard", 15, [own(18, 16), own(1, 154, 2), own(4, 154, 2), own(3, 133),
             switch(4, False)], protect(18, 229))
        step("first-target", 95, [own(18, 16), own(3, 133), switch(4, False)], *clear_base(1, 64))
        step("held", 101, [none(1, 64), none(1, 231), own(4, 154), switch(4, False), switch(9, False)])
        step("second-target", 115, [none(1, 231), own(4, 154), own(3, 133), switch(4, False)], *clear_base(4, 64))
        step("swarm", 115, [switch(4), switch(9), none(19, 231), own(3, 133), own(3, 37, 10)])
    elif mission == "T10" and case == "story-garrison":
        # Let the unmodified AI handoffs run after 630 and 1260 seconds.
        # Protect the command centers so the early death branch cannot
        # substitute for the later timer.
        step("capital", 15, [own(17, 19), own(6, 127), own(0, 106, 2), switch(9, False)],
             protect(18, 229), protect(0, 106), protect(17, 19))
        step("before-orders", 620, [own(6, 127), own(0, 106, 2), switch(9, False)])
        step("after-orders", 640, [own(6, 127), own(0, 106, 2), switch(9, False)])
        step("before-relief", 1250, [own(0, 106, 2), own(6, 127), switch(9, False)])
        step("relief", 1260, [own(0, 106, 2), own(6, 127), switch(9),
             condition(15, 0, 106, 0, op=10), own(17, 19)], destroy(6, 127))
    else:
        raise ValueError("Unknown Terran exercise")
