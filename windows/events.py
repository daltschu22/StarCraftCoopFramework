"""State changes that can be missed by going directly to an ending."""
from journey import bring, condition, own, switch


def events(mission, case, first, second, step, action, move, add):
    def protect(player, unit):
        return action(43, player=player, unit=unit, location=64, op=4)

    def exact(player, unit, n):
        return condition(2, player, unit, n, op=10)

    if mission == "BZ06" and case == "story-counter":
        # The original change of objective needs two enemy structures
        # inside the landing zone. Observe both sides of that threshold.
        step("landing", 18, [exact(6, 15, 30), switch(8, False),
             condition(3, 20, 231, 0, op=10, location=9)], add(4, 131, 13))
        step("one-building", 27, [switch(8, False), exact(6, 15, 30),
             condition(3, 20, 231, 1, op=10, location=9)], add(5, 131, 21))
        step("two-buildings", 27, [bring(20, 231, 9, 2), switch(8, False)])
        # Every decrement requires the original custom score to agree for
        # both commanders. Never set a score or the mission's switches.
        for n in range(30, -1, -1):
            scores = [condition(21, p, amount=n, op=10, switch=7) for p in (first, second)]
            remove = [action(23, player=6, unit=15, location=64, op=1)] if n else []
            step("count-" + str(n), 27, [switch(8), exact(6, 15, n), *scores], *remove)
    elif mission == "Z05" and case in ("story-doors", "story-bypass"):
        step("squad", 18, [own(first, 51), own(second, 37, 6), switch(1)],
             protect(first, 51), protect(second, 37), move(second, 37, 24))
        step("prison", 20, [switch(1, False), own(first, 37, 3), own(second, 37, 10)],
             move(first, 51, 3))
        step("teleported", 20, [switch(2), bring(first, 51, 6)], move(second, 37, 3))
        step("partner", 20, [bring(second, 37, 6), switch(2)], move(second, 37, 9))
        if case == "story-doors":
            step("encounter", 50, [switch(4, False), own(first, 51)], move(first, 51, 59))
        step("doors", 65, [switch(4, case == "story-doors"), own(second, 37)], move(second, 37, 14))
        step("computer", 85, [own(first, 51), own(second, 37)], move(first, 51, 20))
        step("inside", 85, [bring(first, 51, 20)])
    elif mission == "Z08" and case in ("story-west", "story-east", "story-south", "story-intercept"):
        # Wait for the first scheduled infiltrator, protecting both bases
        # until the mission itself creates it at 90 seconds.
        step("bases", 20, [own(first, 51), own(1, 154), own(2, 154, 2), exact(1, 74, 0)],
             protect(18, 231), protect(first, 51))
        exits = {"story-west": 17, "story-east": 19, "story-south": 18}
        intercept = case == "story-intercept"
        step("departure", 90, [own(1, 74), own(1, 154), switch(10, False)],
             action(22, player=1, unit=74) if intercept else move(1, 74, exits[case]))
        if intercept:
            # The first faction must stay without a Nexus through the
            # second attack. Prevent its probes from rebuilding in between.
            step("intercepted", 100, [exact(1, 74, 0), own(2, 154, 2)],
                 action(24, player=1, unit=64), action(24, player=1, unit=154))
            step("last-base", 120, [exact(1, 154, 0), exact(1, 64, 0), own(2, 154, 2)],
                 action(24, player=2, unit=64), action(24, player=2, unit=154))
        else:
            step("escape", 90, [bring(1, 74, exits[case]), own(first, 51)])
    else:
        raise ValueError("Unknown mission event")
