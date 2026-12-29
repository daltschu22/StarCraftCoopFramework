"""Exercise the BP02 ambush, character transfer and both warp gate scenes."""
from journey import bring, condition, own, switch


def ambush(case, first, second, step, action, move, add):
    # The Nexus starts an encounter scaled to the number of zealots in
    # region 23. Use the existing four zealots for all starting splits.
    stalled = case.startswith("story-gap-")
    prefix = "story-gap-" if stalled else "story-wave-"
    split = case.removeprefix(prefix)
    if len(split) != 2 or not split.isdigit() or not case.startswith(prefix):
        raise ValueError("Expected a BP02 defender split")
    a, b = map(int, split)
    if max(a, b) > 4 or (stalled and split not in ("20", "02")):
        raise ValueError("Unexpected BP02 defender count")

    def present(player, count):
        return condition(3, player, 65, count, op=10, location=23)

    place = []
    for owner, count in ((first, a), (second, b)):
        if count:
            place.append(action(39, player=owner, unit=65, location=64, amount=4, op=min(2, count)))
        if count > 2:
            place.append(add(owner, 65, 4, count - 2))
    step("scout", 18, [own(first, 65, 2), own(second, 65, 2), own(1, 61, 4),
                       present(first, 0), present(second, 0), switch(0, False)],
         *place, action(43, player=18, unit=65, location=64, op=4))
    step("nexus", 22, [present(first, a), present(second, b), switch(1, False), switch(6, False)],
         add(first, 154, 23), action(43, player=first, unit=154, location=64, op=4))
    count = a + b
    if stalled:
        # Leave the exact same split in place for thirty game seconds.
        # Only then send one more zealot to let the original script recover.
        waiting = [switch(0), switch(6), switch(1, False), own(first, 154),
                   present(first, a), present(second, b), condition(2, 3, 38, 0, op=10)]
        step("waiting", 27, waiting)
        step("relief", 60, waiting, move(second if a else first, 65, 4))
        count += 1
    expected = (6, 7, 9, 10, 12)[min(4, count)]
    step("wave-" + str(expected), 22, [switch(1), switch(6, False), switch(5, False),
         condition(2, 3, 38, expected, op=10), own(1, 61, 4)])
    step("arrival", 22, [switch(3), own(1, 61, 4)], action(22, player=3, unit=38))
    step("reinforced", 22, [switch(5), own(first, 61, 2), own(second, 61, 2)])
    step("orders", 22, [switch(2), switch(12), switch(4, False), switch(11, False),
         own(4, 231), switch(9, False)], action(24, player=4, unit=231))
    step("gate", 145, [condition(2, 4, 231, 0, op=10), switch(9, False),
         own(first, 61, 2), own(second, 61, 2)], move(first if a >= b else second, 61, 31))
    step("extraction", 145, [switch(9), bring(18, 61, 8)])


def verify_waves():
    """Check the original and staged AI records, including larger armies."""
    from fixture import align_ambush
    from scenario import ROOT, actions, conditions, scenario, triggers
    source = scenario("BP02")
    original = list(triggers(source))[9:16]
    revised = list(triggers(align_ambush(source)))[9:19]

    def wave(records, a, b):
        for i, t in enumerate(records, 10):
            gate, *tests = conditions(t)
            if (gate[4:7] != (2, 11, 6) or sum(t[2372:2399]) != 1 or t[2375] != 1 or not tests):
                raise ValueError("Unexpected ambush owner or gate")
            match = True
            for zone, p, threshold, unit, op, kind, *_ in tests:
                if (zone, unit, kind) != (23, 65, 3) or op not in (0, 10) or threshold > 4:
                    raise ValueError("Unexpected defender check")
                count = {0: a, 5: b, 18: a + b}[p]
                match &= count == threshold if op == 10 else count >= threshold
            *create, clear = (a for a in actions(t) if a[7] != 47)
            if (clear[5:9] != (6, 0, 13, 5) or [x[0] for x in create] != [2, 3, 4, 5, 6, 20]
                    or not all(x[4] == 3 and x[6:8] == (38, 11) for x in create)):
                raise ValueError("Unexpected ambush action")
            if match:
                # Every successful rule clears the gate in the same pass.
                return i, sum(x[8] for x in create)
        return "", ""

    lines = ["p1_zealots\tp6_zealots\toriginal_rule\toriginal_wave\tstaged_rule\tstaged_wave"]
    # All comparisons are to integers up through four, so five also
    # represents every larger force for this set of conditions.
    for a in range(6):
        for b in range(6):
            before, after = wave(original, a, b), wave(revised, a, b)
            if ((before[0] and before != after) or after[1] != (6, 7, 9, 10, 12)[min(a + b, 4)]):
                raise ValueError(f"Unexpected ambush at {a} + {b}")
            lines.append("\t".join(map(str, (a, b, *before, *after))))
    (ROOT / "evidence" / "ambush-layout.tsv").write_bytes(("\n".join(lines) + "\n").encode("ascii"))
