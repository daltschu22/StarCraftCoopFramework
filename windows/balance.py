"""Measure the pre-trigger map layout. Never rewrite a mission or score its difficulty."""
import csv
import io
import math
import struct
from collections import Counter

from scenario import ROOT, MAPS, actions, conditions, scenario, sections, triggers

WORKERS = {7, 41, 64}
# Same exclusions as the game observer. Scripted sight and ammunition
# have no independent orders, even though they appear in the unit totals.
AUXILIARY = {4, 6, 13, 14, 18, 24, 26, 31, 33, 35, 36, 59, 73, 85, 89, 90,
             93, 94, 95, 96, 97, 101, 105}
MOBILE = set(range(106)) - WORKERS - AUXILIARY
PRODUCTION = {7: "T", 41: "Z", 64: "P", 106: "T", 131: "Z", 132: "Z", 133: "Z", 154: "P"}
BASES = {106, 131, 132, 133, 154}
DEFENSE = {124, 125, 144, 146, 162}
MINERALS = {176, 177, 178}
# Single-player bookkeeping slots and start markers are omitted. Mobile
# includes support units, transports, heroes and Overlords, with no weighting.
FIELDS = ("workers", "near_base", "bases", "mobile", "defenses", "patches", "geysers")


def restrictions(data, slot, width, attributes):
    """Resolve each per-player override against the matching global default."""
    if len(data) != width * (13 * attributes + 12):
        raise ValueError("Unexpected restriction table size")
    resolved = []
    for index in range(width):
        pos = slot * width + index
        use_default = data[13 * attributes * width + pos]
        if use_default not in (0, 1):
            raise ValueError("Invalid default selector")
        resolved.append(tuple(
            data[(12 * attributes + attr) * width + index] if use_default else
            data[attr * 12 * width + pos] for attr in range(attributes)))
    return resolved


def limits(chunks, p):
    upgrades = (b"PUPx", 61) if b"PUPx" in chunks else (b"UPGR", 46)
    research = (b"PTEx", 44) if b"PTEx" in chunks else (b"PTEC", 24)
    return [restrictions(chunks[b"PUNI"], p, 228, 1),
            restrictions(chunks[upgrades[0]], p, upgrades[1], 2),
            restrictions(chunks[research[0]], p, research[1], 2)]


def placement(units, player):
    mine = [(unit, xy) for owner, unit, xy in units if owner == player]
    bases = [xy for unit, xy in mine if unit in BASES]
    near = lambda xy: any(math.dist(xy, base) <= 12 * 32 for base in bases)
    workers = [xy for unit, xy in mine if unit in WORKERS]
    mobile = Counter(unit for unit, _ in mine if unit in MOBILE)
    return {
        "workers": len(workers), "near_base": sum(map(near, workers)) if bases else None,
        "bases": len(bases), "mobile": sum(mobile.values()),
        "defenses": sum(unit in DEFENSE for unit, _ in mine),
        "patches": sum(unit in MINERALS and near(xy) for _, unit, xy in units) if bases else None,
        "geysers": sum(unit in {188, 110, 149, 157} and near(xy) for _, unit, xy in units) if bases else None,
        "composition": mobile,
    }


def pair(values):
    return ",".join("-" if x is None else str(x) for x in values)


def other_race_rules(mid, data, roles):
    """Flag explicit off-race worker and base requirements for a game check."""
    races = dict(zip(roles, [MAPS[mid][k + "_race"] for k in ("first", "second")]))
    rules = list(triggers(data))
    for n, trigger in enumerate(rules, 1):
        for zone, owner, count, unit, op, kind, *_ in conditions(trigger):
            if kind not in (2, 3) or op not in (0, 10) or count == 0 or owner not in races:
                continue
            if unit not in PRODUCTION or PRODUCTION[unit] == races[owner]:
                continue
            sources = [i for i, rule in enumerate(rules, 1) if any(
                act[6] == unit and (act[7] in (11, 44) and act[4] == owner or
                                    act[7] == 48 and act[5] == owner)
                for act in actions(rule))]
            yield {"id": mid, "record": n, "slot": owner + 1, "race": races[owner],
                   "unit": unit, "required_race": PRODUCTION[unit], "location": zone,
                   "count": count, "direct_sources": pair(sources)}


def measure(mid, flagged=None):
    meta = MAPS[mid]
    d = scenario(mid)
    chunks = dict(sections(d))
    army = chunks[b"UNIT"]
    if len(army) % 36:
        raise ValueError("Partial placed unit")
    units = [(army[i + 16], struct.unpack_from("<H", army, i + 8)[0],
              struct.unpack_from("<HH", army, i + 4)) for i in range(0, len(army), 36)]
    roles = [int(meta[r + "_slot"]) - 1 for r in ("first", "second")]
    if flagged is not None:
        flagged.extend(other_race_rules(mid, d, roles))
    a, b = [placement(units, p) for p in roles]
    options = [limits(chunks, p) for p in roles]
    differences = [sum(x != y for x, y in zip(left, right)) for left, right in zip(*options)]
    # Count actual rescue / reinforcement sources separately from placement.
    grants = [sum(act[7] in (11, 44, 48) and (act[5] if act[7] == 48 else act[4]) == p
                  for t in triggers(d) for act in actions(t)) for p in roles]
    return {
        "id": mid, "slots": pair([p + 1 for p in roles]),
        "races": pair([meta[r + "_race"] for r in ("first", "second")]),
        **{k: pair([a[k], b[k]]) for k in FIELDS},
        "same_mobile_types_and_counts": int(a["composition"] == b["composition"]),
        "unit_rules_differ": differences[0], "upgrade_rules_differ": differences[1],
        "tech_rules_differ": differences[2], "direct_grant_actions": pair(grants),
    }


def publish(file, rows):
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=rows[0], delimiter="\t", lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    (ROOT / "evidence" / file).write_bytes(output.getvalue().encode("utf8"))


if __name__ == "__main__":
    flagged = []
    rows = [measure(mid, flagged) for mid in MAPS]
    publish("balance-layout.tsv", rows)
    publish("worker-gates.tsv", flagged)
    print(len(flagged), "off-race worker or base requirements")
    print(len(rows), "layouts")
    for field in FIELDS:
        diff = [row["id"] for row in rows if len(set(row[field].split(","))) > 1]
        print(field, "differ", len(diff), diff[:12])
    for key in ["unit_rules_differ", "upgrade_rules_differ", "tech_rules_differ"]:
        print(key, [r["id"] for r in rows if r[key]][:10])
