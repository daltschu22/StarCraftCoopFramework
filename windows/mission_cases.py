"""States for end-condition exercises. These never create a result action.

Player and switch indices here are the zero-based CHK indices. Locations are
one-based. UMS groups 17, 18, 19 and 20 mean all players and forces 1, 2 and 3.
"""
from scenario import MAPS


def conditions_for(mission, case, action):
    first = int(MAPS[mission]["first_slot"]) - 1

    def remove(unit, owner=17):
        return action(24, player=owner, unit=unit)

    def create(unit, location=64, count=1, owner=first):
        return action(44, player=owner, unit=unit, location=location, op=count)

    def switch(index):
        return action(13, amount=index, op=4)

    def timer(seconds):
        return action(14, op=7, time=seconds)

    def recovered(unit, location=64):
        return action(48, player=17, unit=unit, location=location, amount=first)

    # Prefer the events which set a decision switch where practical. For
    # multi-stage stories seed a late prerequisite, leaving its test and the
    # ending sequence to the original mission. Never submit these to a save.
    win = {
        "T01": [recovered(19), create(111, 8), create(0, 9, 10, 0), create(0, 9, 10, 1)],
        "T04": [create(20, 20)],
        "T05": [remove(231, 19)],
        "T06": [create(19, 2), create(11, 2, 2)],
        "T07": [create(217, 1)],
        "T08": [remove(231, 20)],
        "T09": [remove(231, 19)],
        "T10": [remove(127)],
        "Z01": [action(39, player=first, unit=37, location=64, amount=3),
                create(142, 5), create(135, 6), remove(231, 5)],
        "Z02": [create(216, 1)],
        "Z03": [remove(231, 14)],
        "Z04": [remove(106, 20)],
        "Z05": [create(51, 20)],
        "Z06": [switch(1), remove(79)],
        "Z07": [remove(231, 19)],
        "Z08": [remove(154, 1), remove(154, 2)],
        "Z09": [create(219, 1)],
        "Z10": [create(219, 2)],
        "P01": [remove(231, 0), remove(231, 6)],
        "P02": [remove(151, 19)],
        "P03": [remove(231, 14)],
        "P04": [create(79, 1), create(19, 1)],
        "P05": [create(79, 20), create(65, 21), create(65, 22)],
        "P06": [create(75)],
        "P07": [switch(4)],
        "P08": [remove(168, 0)],
        "P09": [switch(0), switch(1)],
        "P10": [remove(147, 3)],
        "BP01": [switch(44), create(19, 153)],
        "BP02": [remove(231, 4), create(65, 8)],
        "BP03": [create(51, 40, owner=3)],
        "BP04": [switch(7)],
        # Let all five sector rules and their final conjunction run.
        "BP05": [remove(200, 7)],
        "BP06": [action(39, player=first, unit=64, amount=8, location=64, op=1)],
        "BP07": [switch(255), create(42, 72, owner=3)],
        "BP08": [switch(255)],
        "BT01": [remove(106, 0)],
        "BT02": [create(12), switch(2), remove(12, 19)],
        "BT03": [remove(133, 26), create(99, 5)],
        "BT05a": [switch(50)],
        "BT05b": [switch(10)],
        "BT06": [create(11, 2, owner=7)],
        "BT07": [create(0, 43)],
        "BT08": [switch(255)],
        "BZ01": [switch(254)],
        "BZ02": [remove(190, 19)],
        "BZ04": [remove(231, 26)],
        "BZ05": [remove(231, 20), remove(231, 19), remove(29, 2), remove(78, 2)],
        "BZ06": [remove(15, 6)],
        "BZ07": [switch(6), timer(3)],
        "BZ08": [switch(55), remove(74, 0)],
        "BZ10": list(map(switch, [255, 0, 1, 2])),
        "BZbonus": [create(75, 4)],
    }
    structures = [remove(231, 18)]
    force = [remove(229, 18)]
    loss = {
        "T01": [remove(19)], "T04": [remove(20)], "T05": [remove(19)],
        "T06": [remove(126)], "T07": [remove(16)], "T08": [remove(29)],
        "T09": [remove(16)], "T10": [remove(19)],
        "Z01": force, "Z02": [switch(0), timer(3)], "Z03": [remove(150, 18)],
        "Z04": [switch(0), remove(150, 18)], "Z05": [remove(51, 18)],
        "Z06": [remove(51, 18)], "Z07": force, "Z08": [remove(51)],
        "Z09": force, "Z10": force,
        "P01": [remove(77)], "P02": force, "P03": force,
        "P04": [remove(79)], "P05": [remove(79, 18)], "P06": [remove(79, 18)],
        "P07": [remove(78, 20)], "P08": [remove(28, 18)],
        "P09": [remove(78, 18)], "P10": [remove(75, 18)],
        "BP01": [remove(75, 18)], "BP02": force, "BP03": structures,
        "BP04": [switch(99), *structures], "BP05": [remove(88, 18)],
        "BP06": structures, "BP07": structures, "BP08": structures,
        "BT01": structures, "BT02": [switch(2), remove(12, 18), create(12, owner=0)],
        "BT03": [switch(1), *structures], "BT04": structures,
        "BT05a": structures, "BT05b": structures, "BT06": [switch(3), *structures],
        "BT07": [switch(49), timer(3)], "BT08": structures,
        "BZ01": [switch(253)], "BZ02": [switch(20), *force],
        "BZ03": [remove(78, 18)], "BZ04": structures, "BZ05": [switch(99), *structures],
        "BZ06": structures, "BZ07": [remove(104)], "BZ08": structures,
        "BZ09": structures, "BZ10": structures, "BZbonus": [switch(3), remove(75)],
    }
    key = "BZ04" if mission.startswith("BZ04") else mission
    return {"win": win, "loss": loss}[case][key]
