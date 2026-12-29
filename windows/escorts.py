"""Rescue, supply and escort the original named units through their objectives."""
from journey import bring, condition, countdown, own, switch


def escorts(mission, case, first, second, step, action, move, timer):
    def protect(player, unit):
        return action(43, player=player, unit=unit, location=64, op=4)

    def absent(player, unit):
        return condition(2, player, unit, 0, op=10)

    def remove(player, unit):
        return action(24, player=player, unit=unit)

    if mission == "P02" and case in ("story-relief", "story-fallen"):
        # Both commanders have to get their own reinforcements, but only
        # the campaign can create the hero and arm the defeat trigger.
        step("hold", 12, [own(6, 151), absent(17, 77), condition(1, amount=860),
                          countdown(900), switch(4, False)], protect(18, 229))
        step("last-minutes", 35, [own(6, 151), absent(17, 77), switch(4, False)], timer(30))
        step("before", 35, [condition(1, amount=1), countdown(8), absent(17, 77), switch(4, False)])
        step("relief", 35, [countdown(0), own(first, 83, 2), own(second, 83, 2),
                            own(first, 66, 6), own(second, 66, 6), own(17, 77)])
        step("hero", 35, [switch(4), own(18, 77), own(6, 151)])
        step("counterattack", 105, [switch(4), own(18, 77), own(6, 151)],
             remove(18, 77) if case == "story-fallen" else remove(6, 151))
    elif mission == "P04" and case == "story-evacuation":
        step("approach", 18, [own(2, 79), own(2, 19), switch(13), switch(0, False)],
             protect(18, 230), move(first, 65, 60))
        step("settlements", 18, [own(18, 79), own(first, 154), own(second, 154),
                                 own(first, 64, 4), own(second, 64, 4)],
             protect(18, 229), move(second, 65, 10))
        step("rendezvous", 18, [own(18, 79), own(18, 19), switch(0, False)], protect(18, 230))
        step("ambush", 18, [switch(0), own(0, 39), own(0, 38, 20)])
        step("orders", 18, [switch(1), own(18, 79), own(18, 19)])
        step("first-hero", 165, [own(18, 79), own(18, 19)], move(18, 79, 1))
        step("waiting", 165, [bring(18, 79, 1), condition(3, 18, 19, 0, op=10, location=1)])
        step("second-hero", 190, [bring(18, 79, 1), own(18, 19)], move(18, 19, 1))
        step("extraction", 190, [bring(18, 79, 1), bring(18, 19, 1)])
    elif mission == "P06" and case == "story-cell":
        step("corridor", 18, [own(second, 79), own(first, 65), own(second, 65), own(2, 75)],
             protect(18, 230), move(first, 65, 17))
        step("reinforcements", 18, [switch(3), own(first, 66), own(second, 66),
                                    own(first, 65, 2), own(second, 65, 2)], protect(18, 230))
        step("first-squad", 38, [own(2, 75)], move(first, 66, 34))
        step("marines", 38, [own(first, 0, 5), own(second, 0, 5)], protect(18, 230))
        step("second-squad", 57, [own(2, 75)], move(second, 66, 35))
        step("survivors", 57, [own(first, 0, 9), own(second, 0, 9)], protect(18, 230))
        step("first-lock", 77, [switch(1, False)], move(first, 66, 28))
        step("second-lock", 102, [switch(1), switch(5, False)], move(second, 66, 30))
        step("prison", 124, [switch(5), own(second, 79), own(2, 75)], move(second, 79, 41))
        step("freed", 124, [own(18, 75), own(second, 79)])
    elif mission == "BT01" and case in ("story-alliance", "story-fallen"):
        step("contact", 24, [own(2, 99), own(1, 106, 2), own(first, 106), own(second, 106),
                             switch(0, False), switch(1, False)],
             protect(18, 229), move(first, 0, 2))
        step("arrival", 24, [bring(first, 0, 2), switch(0, False)])
        step("defection", 24, [switch(0), switch(1), own(first, 106, 2), own(second, 106, 2),
                               own(first, 7, 6), own(second, 7, 6)])
        step("agent", 24, [switch(4), own(18, 99), own(0, 106)])
        step("decision", 140, [switch(4), own(18, 99), own(0, 106)],
             remove(18, 99) if case == "story-fallen" else remove(0, 106))
    else:
        raise ValueError("Unknown escort sequence")
