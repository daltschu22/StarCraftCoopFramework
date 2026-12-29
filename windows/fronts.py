"""Test separate targets, counterattacks and the final base on both screens."""
from itertools import permutations

from journey import bring, condition, own, switch


def fronts(mission, case, first, second, step, action, move, add):
    def absent(player, unit):
        return condition(2, player, unit, 0, op=10)

    def protect(player, unit):
        return action(43, player=player, unit=unit, location=64, op=4)

    def remove(player, unit):
        return action(24, player=player, unit=unit)

    def attack(player, unit, zone):
        return action(46, player=player, unit=unit, amount=zone, location=64, op=2)

    if mission == "Z03" and case in ("story-army", "story-outpost"):
        # Record 1 accepts a small remaining army. Record 3 accepts no
        # structures. Keep the other condition false through the ending.
        step("chrysalis", 18, [own(first, 150), own(second, 131), own(6, 106),
                               own(6, 230, 10), switch(7, False)], protect(18, 229))
        if case == "story-army":
            step("last-base", 38, [switch(7, False), own(6, 106), own(6, 230, 10)],
                 *[remove(6, u) for u in (109, 110, 111, 112, 113, 114, 122, 124, 125)])
            step("last-troops", 58, [switch(7, False), own(6, 106), own(6, 230, 8)], remove(6, 230))
            step("survivors", 58, [switch(7), own(6, 106), own(first, 150)])
        else:
            step("outpost", 48, [switch(7, False), own(6, 106), own(6, 230, 10)], remove(6, 231))
            step("survivors", 48, [switch(7), own(6, 230, 7), absent(6, 231), own(first, 150)])
    elif mission == "Z07" and case == "story-perimeter":
        step("western-front", 22, [own(first, 43), own(second, 43), own(0, 231), switch(10, False)],
             protect(18, 230), move(first, 43, 3))
        step("alarm", 22, [switch(10), bring(first, 43, 3), own(0, 231)])
        step("eastern-front", 44, [switch(10), own(0, 231)], move(second, 43, 5))
        step("entered", 44, [bring(second, 43, 5), own(0, 231)])
        step("outpost", 65, [own(0, 133), bring(0, 231, 4)], action(23, player=0, unit=231, location=4))
        step("hive", 100, [own(0, 133), condition(3, 0, 231, 0, op=10, location=4)], remove(0, 231))
    elif mission == "P03" and case in ("story-hive", "story-lair"):
        # The computer uses Deaths to launch the appropriate counterattack
        # after its ally loses a specific structure. Require a real kill.
        hive = case == "story-hive"
        enemy, target, zone, rival, base = (0, 133, 4, 6, 132) if hive else (6, 132, 3, 0, 133)
        pilot = first if hive else second
        step("strike", 18, [bring(enemy, target, zone), own(rival, base), own(pilot, 70)],
             add(pilot, 70, zone, 24), protect(18, 229), attack(pilot, 70, zone))
        step("kill", 18, [condition(5, pilot, target, 1), condition(15, enemy, target, 1),
                          own(rival, base)])
        wave = [own(rival, 44, 10), own(rival, 43, 15)] if hive else [own(rival, 38, 35)]
        step("counterattack", 18, [own(rival, base), *wave], remove(enemy, 231))
        step("second-base", 110, [absent(enemy, 231), own(rival, base)], remove(rival, 231))
    elif mission == "BZ03" and case == "story-demolition":
        # Preserve the actual five starting centers. Remove them in separate
        # attacks and leave the 21,000 mineral award entirely to record 16.
        step("landing", 22, [own(18, 78), own(first, 41, 4), own(second, 41, 4),
                             own(19, 106, 5), absent(18, 130)], protect(18, 229))
        for i, (owner, loc) in enumerate(((1, 3), (6, 1), (4, 2), (5, 5))):
            step("center-" + str(i + 1), 36 + i * 16,
                 [bring(owner, 106, loc), condition(2, 19, 106, 5 - i, op=10), absent(18, 130)],
                 remove(owner, 106))
        step("one-left", 100, [bring(0, 106, 4), condition(2, 19, 106, 1, op=10), absent(18, 130)],
             action(26, player=first, amount=10000, op=7), action(26, player=second, amount=9999, op=7))
        step("last-center", 120, [condition(4, 18, amount=19999, op=10), bring(0, 106, 4),
                                  absent(18, 130)], remove(0, 106))
        step("grant", 120, [condition(4, first, amount=10500, op=10),
                            condition(4, second, amount=10500, op=10), absent(18, 130)])
    elif mission.startswith("BZ04") and case == "story-coalition":
        # All 21 variants start with five enemy Ultralisks. Only BZ04h
        # lacks the co-op pack's additional spawn order at 20 seconds.
        index = ord(mission[-1]) - ord("a")
        pilot = (first, second)[index % 2]
        defense = 21 if mission[-1] in "bci" else 23
        extra = mission != "BZ04h"
        step("defense", 12, [own(1, 106, 2), own(6, 106), own(4, 133), switch(0, False)],
             protect(18, 229))
        step("before-wave", 17, [condition(2, 4, 39, 5, op=10), switch(0, False)])
        # Count the attack before arranging a real kill for the two
        # transmissions. Moving one enemy avoids a pathfinding dependency.
        step("six-ultralisks" if extra else "five-ultralisks", 23,
             [condition(2, 4, 39, 6 if extra else 5, op=10), switch(0, False)],
             move(4, 39, defense), add(pilot, 43, defense, 20), protect(pilot, 43), attack(pilot, 43, defense))
        step("intercept", 23, [condition(5, 18, 39, 1), condition(15, 4, 39, 1), switch(0, False)])
        # Rotate through all orders of defeat. Each remaining opponent
        # must keep the ending locked. Remove builders to prevent rebuilds.
        orders = list(permutations((1, 6, 4)))
        order = orders[index % len(orders)]
        for i, enemy in enumerate(order):
            required = [absent(p, 231) if j < i else own(p, 231) for j, p in enumerate(order)]
            step("clear-p" + str(enemy + 1), 50 + i * 20, [*required, switch(0, False)],
                 remove(enemy, 41 if enemy == 4 else 7), remove(enemy, 231))
        step("ending", 90, [switch(0), switch(255, False), own(first, 131), own(second, 131)])
    else:
        raise ValueError("Unknown front sequence")
