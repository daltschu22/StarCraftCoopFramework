"""Drive successive mission states. Each step waits for the previous proof.

Every probe runs in the UMS engine. Its only bookkeeping is an unused switch.
The script checks the source for switch conflicts before staging the map.
"""
import struct
from scenario import MAPS, actions, conditions, triggers
from inventory import record_id


def condition(kind, player=0, unit=0, amount=0, op=0, location=0, switch=0):
    return struct.pack("<IIIHBBBBH", location, player, amount, unit, op, kind, switch, 0, 0)


def own(player, unit, count=1):
    return condition(2, player, unit, count)


def bring(player, unit, location, count=1):
    return condition(3, player, unit, count, location=location)


def switch(index, enabled=True):
    return condition(11, switch=index, op=2 if enabled else 3)


def countdown(seconds):
    return condition(1, amount=seconds, op=1)


def journey(mission, case, data, action):
    first = int(MAPS[mission]["first_slot"]) - 1
    second = int(MAPS[mission]["second_slot"]) - 1
    lead, follow = (second, first) if case.endswith("second") else (first, second)
    used = {a[5] for t in triggers(data) for a in actions(t) if a[7] == 13}
    used.update(c[6] for t in triggers(data) for c in conditions(t) if c[5] == 11)
    switches = iter(i for i in range(254, -1, -1) if i not in used)
    steps = []
    previous = None

    def step(label, seconds, tests, *inputs):
        nonlocal previous
        required = [condition(12, amount=seconds), *tests]
        if previous is not None:
            required.append(switch(previous))
        previous = next(switches)
        commands = [*inputs, action(13, amount=previous, op=4)]
        if len(required) > 16 or len(commands) > 64:
            raise ValueError("Input exceeds standard trigger limits")
        record = bytearray(2400)
        record[:20 * len(required)] = b"".join(required)
        record[320:320 + 32 * len(commands)] = b"".join(commands)
        record[2372 + first] = 1
        steps.append((label, bytes(record)))

    def move(player, unit, location):
        return action(39, player=player, unit=unit, amount=location, location=64, op=1)

    def add(player, unit, location=64, count=1):
        return action(44, player=player, unit=unit, location=location, op=count)

    def timer(seconds):
        return action(14, op=7, time=seconds)

    if mission == "T01" and case in ("rally-first", "rally-second"):
        step("approach", 18, [own(2, 19)], move(lead, 0, 1))
        step("rescued", 20, [own(18, 19)], add(lead, 111, 8))
        step("first-barracks", 40, [own(lead, 111)], add(follow, 111, 11))
        step("second-barracks", 56, [own(follow, 111)], add(lead, 0, 9, 7))
        step("one-ready", 64, [own(lead, 0, 10), condition(2, follow, 0, 9, op=1)])
        step("both-ready", 80, [own(lead, 0, 10)], add(follow, 0, 9, 7))
    elif mission == "T02" and case in ("rescue-first", "rescue-second"):
        # The trigger for donating buildings uses Current Player, while the
        # reinforcements use Force 1. Start with one commander outside the base.
        step("approach", 18, [own(3, 106, 2), switch(255, False)], move(lead, 0, 2))
        step("entered", 18, [bring(lead, 0, 2), switch(255, False)])
        step("base-split", 18, [switch(255), own(first, 106, 2), own(second, 106, 2),
                               bring(first, 125, 9), bring(second, 125, 6)])
        step("reinforced", 18, [own(first, 32, 2), own(second, 32, 2)], move(follow, 0, 2))
        step("joined", 40, [bring(follow, 0, 2)], add(follow, 8, 7))
        step("outpost", 45, [bring(first, 125, 7), own(first, 7, 3), own(second, 7, 3)])
        scout = 0 if lead == first else 32
        step("scout", 65, [own(19, 130)], move(lead, scout, 3))
        step("contact", 65, [bring(lead, scout, 3), bring(19, 130, 3)])
        step("finish", 95, [own(19, 130), switch(2, False)], action(22, player=17, unit=130))
    elif mission == "T03" and case in ("warnings", "full-clock"):
        # Keep the base intact for an unattended defense. The full-clock
        # path leaves the map's countdown and all attack timings untouched.
        step("defend", 0, [own(first, 231), own(second, 231)],
             action(43, player=18, unit=231, location=64, op=4))
        fast = case == "warnings"
        step("timer-started", 54, [switch(0), condition(1, amount=1700)], *([timer(605)] if fast else []))
        step("ten-minutes", 60, [countdown(600)])
        step("five-minute-approach", 88, [countdown(585)], *([timer(305)] if fast else []))
        step("five-minutes", 94, [countdown(300)])
        step("one-minute-approach", 120, [countdown(285)], *([timer(65)] if fast else []))
        step("one-minute", 126, [countdown(60)])
        step("evacuation", 150, [countdown(45)], *([timer(4)] if fast else []))
        step("dropships", 150, [countdown(0), own(20, 11, 5)])
    elif mission == "T03" and case == "no-shortcut":
        # Record 4's switch-writing action is disabled in this release.
        # Destroy the hatcheries with ample time left. Only the standard
        # countdown ending should run, never the early route in record 5.
        # Eliminate enemy drones as well to keep the zero-hatchery state
        # stable between observations, even when an enemy AI tries to rebuild.
        step("hatcheries", 54, [switch(0), switch(1, False), own(19, 131)],
             action(22, player=19, unit=41), action(22, player=19, unit=131))
        step("cleared", 66, [condition(2, 19, 131, 0, op=1), switch(1, False)])
        step("still-defending", 100, [condition(2, 19, 131, 0, op=1),
                                      switch(1, False), condition(1, amount=1600)], timer(4))
        step("extraction", 100, [countdown(0), own(20, 11, 5)])
    elif mission == "T04" and case in ("security-first", "security-second"):
        for j, zone in enumerate((28, 27, 26, 29)):
            player = (lead, follow)[j % 2]
            step("approach-" + str(zone), 18 + 24 * j, [], move(player, 0, zone))
            step("zone-" + str(zone), 18, [bring(player, 0, zone)])
        step("data-room", 118, [switch(4, False)], add(lead, 20, 20))
        step("downloaded", 118, [switch(4)])
    elif mission == "P10" and case in ("supply", "overlap", "shared-start", "shared-late"):
        step("shared-command", 1, [switch(0), own(lead, 154), own(follow, 106), own(18, 28)])
        step("workers", 15, [own(lead, 64, 4), own(follow, 7, 4), own(follow, 109, 3)])
        step("army", 20, [own(follow, 111), own(follow, 125, 2), own(follow, 124),
                          own(follow, 0, 12), own(follow, 32, 2), own(lead, 74, 4)])
        finish = 45 if case in ("overlap", "shared-start") else 90
        step("heroes", finish, [own(18, 75), own(18, 82), own(18, 28)], action(22, player=3, unit=147))
    elif mission == "T07" and case == "story-withdraw":
        # Use move orders to test the briefing advice. The Wraith must
        # reach the carrier, then the hero and the emitter must travel
        # back into the base. Leave combat and pathfinding to the game.
        step("takeoff", 8, [own(first, 16), own(first, 7, 5), own(second, 8), bring(18, 217, 4)],
             action(46, player=second, unit=8, location=64, amount=4, op=0))
        step("air-cover", 8, [bring(second, 8, 4), bring(first, 7, 4), bring(18, 217, 4)],
             action(46, player=first, unit=16, location=64, amount=3, op=0),
             action(46, player=first, unit=7, location=4, amount=3, op=0))
        step("withdrawn", 8, [bring(first, 16, 3), bring(first, 7, 3, 5), bring(18, 217, 3)])
        # Only the ending is staged. Relocate the workers at the base
        # together so the SCV carrying the emitter is among them.
        step("delivery", 120, [bring(first, 16, 3), bring(18, 217, 3)],
             action(39, player=first, unit=7, location=3, amount=1, op=0))
    elif mission == "T07" and case in ("delivery", "exposed", "covered"):
        step("carrier", 1, [bring(first, 7, 4), own(first, 7, 5), own(second, 7, 4)])
        step("economies", 20, [own(first, 106), own(second, 106), own(first, 114), own(second, 114),
                               condition(4, first, amount=170, op=10), condition(4, second, amount=170, op=10)])
        # Compare an early delivery, leaving the hero exposed, and a later
        # delivery with the hero relocated to safety. No invulnerability.
        if case == "delivery":
            step("escort", 40, [own(18, 16)], move(second, 8, 3))
            step("delivered", 65, [bring(second, 8, 3), bring(first, 7, 4)],
                 action(39, player=first, unit=7, location=4, amount=1, op=1))
        elif case == "exposed":
            step("depart", 40, [own(18, 16), own(second, 8)], move(second, 8, 1))
            step("exposed", 60, [own(18, 16), bring(first, 7, 4)])
        else:
            step("reinforce", 40, [own(18, 16), own(second, 8)], move(second, 8, 4))
            step("cover", 40, [bring(second, 8, 4), bring(first, 7, 4)], move(18, 16, 3))
            step("safe", 55, [bring(18, 16, 3)])
            step("delivered", 100, [bring(18, 16, 3), bring(first, 7, 4)],
                 action(39, player=first, unit=7, location=4, amount=1, op=1))
    elif mission == "BP03" and case == "relief":
        # The drops, ownership transfer, worker delivery, and final cutscene
        # come from the map. Order the delivered units to attack through the
        # base. Triggered removals aren't equivalent to real combat deaths.
        step("unbased", 0, [condition(2, first, 154, 0, op=1), own(second, 154),
                            own(second, 64, 6), own(6, 154), switch(255, False)])
        for n in (1, 4, 6, 8):
            step("dragoons-" + str(n), 0, [own(first, 66, n), switch(255, False)],
                 action(43, player=first, unit=66, location=64, op=4))
        step("assault", 46, [own(6, 154), switch(255, False), bring(3, 231, 45, 4)],
             action(46, player=first, unit=66, location=64, amount=45, op=2))
        step("under-attack", 46, [condition(3, 3, 231, 3, op=1, location=45)],
             action(46, player=first, unit=66, location=64, amount=45, op=2))
        step("base", 46, [switch(255), own(first, 154), own(first, 156, 3), own(first, 165),
                          condition(15, 3, 231, 4)])
        step("probes", 46, [own(first, 64, 4), own(second, 64, 6)])
        for owner, zone, flag in ((3, 3, 0), (4, 7, 1)):
            step("approach-" + str(zone), 100 + flag * 20, [own(owner, 151), switch(flag, False)],
                 action(43, player=second, unit=61, location=64, op=4), move(second, 61, zone))
            step("strike-" + str(zone), 0, [bring(second, 61, zone), own(owner, 151)],
                 action(22, player=owner, unit=151))
            step("secured-" + str(zone), 0, [switch(flag)])
        step("extraction", 0, [switch(9), switch(10), own(3, 42)])
        step("arrival", 0, [switch(50), own(3, 51)])
    elif mission in ("Z09", "Z10") and case.startswith("story-"):
        from crystals import crystals
        crystals(mission, case, first, second, step, action, move, add, timer)
    elif (mission in ("Z03", "Z07", "P03", "BZ03") or mission.startswith("BZ04")) and case.startswith("story-"):
        from fronts import fronts
        fronts(mission, case, first, second, step, action, move, add)
    elif mission in ("P02", "P04", "P06", "BT01") and case.startswith("story-"):
        from escorts import escorts
        escorts(mission, case, first, second, step, action, move, timer)
    elif mission in ("T05", "T06", "T08", "T09", "T10") and case.startswith("story-"):
        from terran import terran
        terran(mission, case, first, second, step, action, move, add)
    elif mission in ("Z06", "P07", "P08", "P09", "BZ07", "BP08", "BZ10") and case.startswith("story-"):
        from objectives import objectives
        objectives(mission, case, data, first, second, step, action, move, timer)
    elif mission in ("Z04", "P01", "BP01", "BP04", "BP07") and case.startswith("story-"):
        from rescues import rescue
        rescue(mission, case, first, second, step, action, move, add, timer)
    elif mission == "BP02" and case.startswith("story-"):
        from ambush import ambush
        ambush(case, first, second, step, action, move, add)
    elif mission in ("BZ06", "Z05", "Z08") and case.startswith("story-"):
        from events import events
        events(mission, case, first, second, step, action, move, add)
    elif mission == "BT02" and case.startswith("story-"):
        from boarding import boarding
        boarding(case, first, second, step, action, move)
    elif mission in ("BT03", "BT05a", "BT05b", "BT06", "BT08") and case.startswith("story-"):
        from expedition import expedition
        expedition(mission, case, first, second, step, action, move)
    elif mission in ("BZ01", "BZ05", "BZ08", "BZbonus") and case.startswith("story-"):
        from strongholds import stronghold
        stronghold(mission, case, first, second, step, action, move, timer)
    elif case.startswith("story-"):
        from story import story
        story(mission, case, first, second, lead, follow, step, action, move, add, timer)
    else:
        raise ValueError("Unknown mission journey")
    return b"".join(t for _, t in steps), [[name, record_id(t)] for name, t in steps]
