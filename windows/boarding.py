"""Follow the original boarding and distribution rules through every sector."""
from journey import bring, condition, countdown, own, switch


def boarding(case, first, second, step, action, move):
    if case not in ("story-fleet", "story-loss"):
        raise ValueError("Unknown boarding exercise")

    def score(player, amount):
        return condition(21, player, amount=amount, op=10, switch=7)

    total = 0
    for sector, zones in enumerate([[2, 5, 6], [28, 29, 35, 49], [70, 93, 96, 8, 43],
                                    [77, 104, 107, 113, 110, 116]]):
        # The second commander controls the pilots. Only the scenario
        # spawns them, transfers the ships and increments either score.
        step("sector-" + str(sector + 1), 22, [switch(4 + sector), own(second, 15, len(zones)),
             own(second, 195, len(zones)), score(second, total), score(sector, 0)],
             action(43, player=18, unit=230, location=64, op=4))
        for index, zone in enumerate(zones):
            total += 1
            step("pilot-" + str(total), 0, [own(second, 15), switch(1, False), bring(second, 195, zone)],
                 move(second, 15, zone))
            step("aboard-" + str(total), 0, [score(second, total), score(sector, index + 1),
                 condition(3, second, 195, 0, location=zone, op=10)])
    step("distributed", 0, [switch(11), switch(249, False), score(second, 18),
                            condition(2, first, 12, 9, op=10), condition(2, second, 12, 9, op=10)])
    step("countdown", 0, [switch(3), switch(0, False), condition(1, amount=1), countdown(60)])
    step("last-seconds", 0, [switch(3), switch(0, False), countdown(6)])
    step("enemy-fleet", 0, [switch(0), switch(2), own(0, 12, 12), own(first, 12, 9), own(second, 12, 9)])
    # A map revealer can show the scene without counting as a unit for
    # Bring. Check the actual fleet at the rendezvous, then leave time
    # for both speeches and the first seconds of live combat.
    step("contact", 0, [switch(2), bring(0, 12, 18), own(first, 12, 9), own(second, 12, 9)])
    step("battle", 275, [switch(2), own(0, 12), own(first, 12), own(second, 12)],
         action(22, player=18 if case == "story-loss" else 0, unit=12))
