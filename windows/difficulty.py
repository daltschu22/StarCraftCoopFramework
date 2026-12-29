"""Build the difficulty catalog from the verified base pack alone.

The output contains no maps, trigger bodies or instructions for arbitrary
patches. Each stage has independently checked input, scenario and MPQ hashes.
"""
from collections import Counter
import csv
from hashlib import sha256
import io
import struct

from balance import BASES, DEFENSE, MINERALS
from cameras import RESTORE, playable as camera_copy, staged_hash
from fixture import align_ambush, align_disruptor, align_landing, align_retreat, align_surrender, common_intro
from scenario import MAPS, ROOT, conditions, scenario, sections, triggers
from scenes import indexed

# Reviewed computer slots on fixed encounters. Never weaken rescue allies,
# civilians, heroes, campaign items or scripted reinforcements. T02 starts
# with a Medium AI and a particularly large group of preplaced defenders.
GUARDS = {
    "T01": [5], "T02": [5], "T04": [7], "T06": [2, 4, 5],
    "Z05": [7], "Z06": [2], "P06": [4, 7],
    "BP01": [4, 5], "BP05": [7], "BT02": [1], "BT07": [4, 5],
    "BZ01": [5, 6], "BZbonus": [1],
}
TROOPS = DEFENSE | {0, 1, 2, 3, 5, 8, 30, 32, 37, 38, 39, 43, 44, 47, 58, 62, 65, 66, 70, 83}
FAMILIES = [[race + kind for kind in kinds] for race in (b"T", b"Z", b"P")
            for kinds in [(b"LOf", b"MED", b"HIf", b"SUP"), (b"LOx", b"MEx", b"HIx", b"SUx")]]


def regular(key, data, views=False):
    if views:
        return camera_copy(key, data)
    if key == "P10":
        mirror = common_intro(next(triggers(data)))
        return b"".join(struct.pack("<4sI", name, len(body)) + body
                        for name, section in sections(data)
                        for body in [mirror + section if name == b"TRIG" else section])
    correction = {"BP02": align_ambush, "BT06": align_landing, "BT08": align_surrender,
                  "BZ02": align_disruptor, "P07": align_retreat}.get(key)
    return correction(data) if correction else data


def easy(key, data):
    chunks = dict(sections(data))
    if sum(1 for _ in sections(data)) != len(chunks):
        raise ValueError("Unexpected duplicate section in " + key)
    owners, forces = chunks[b"OWNR"], chunks[b"FORC"]
    humans = [p for p in range(8) if owners[p] == 6]
    if humans != [int(MAPS[key][r + "_slot"]) - 1 for r in ("first", "second")]:
        raise ValueError("Unexpected players")
    guards = GUARDS.get(key, [])
    count = Counter()

    def opponent(p):
        return 0 <= p < 8 and owners[p] == 5 and forces[p] != forces[humans[0]]

    if not all(opponent(slot - 1) for slot in guards):
        raise ValueError("Unexpected guard slot in " + key)
    # Only the four generic levels within the same race and expansion.
    # A mission-specific AI, area town, rescue, alliance or vision action
    # is never substituted. No human-owned trigger can be edited.
    lower = {script: family[index-1] for family in FAMILIES
             for index, script in enumerate(family) if index}
    result = bytearray(data)
    start = 0
    for name, section in sections(data):
        start += 8
        if name == b"TRIG":
            for n, t in enumerate(triggers(data)):
                for pos, a in indexed(t):
                    if a[7] not in (15, 16):
                        continue
                    code = struct.pack("<I", a[5])
                    if code not in lower:
                        continue
                    active = [p for p in range(8) if owners[p] in (5, 6) and
                              (t[2372+p] or t[2372+17] or t[2372+18+forces[p]])]
                    if (not active or not all(map(opponent, active)) or t[2368] & 8
                            or any(c[5] == 23 for c in conditions(t))):
                        raise ValueError(f"Unexpected AI owner in {key} record {n + 1}")
                    i = start + 2400*n + 320 + 32*(pos-1) + 20
                    if result[i:i+4] != code:
                        raise ValueError("Wrong script offset")
                    result[i:i+4] = lower[code]
                    count["ai"] += 1
        if name == b"UNIT":
            if len(section) % 36:
                raise ValueError("Partial placement")
            placed = [(start+i, *struct.unpack_from("<HHH6xB", section, i+4)) for i in range(0, len(section), 36)]
            bases = [(x, y, owner) for _, x, y, u, owner in placed if u in BASES]
            for i, x, y, u, p in placed:
                if u in MINERALS | {188}:
                    near = [owner for cx, cy, owner in bases if (x-cx)**2 + (y-cy)**2 <= (12*32)**2]
                    if not near or not set(near).issubset(humans):
                        continue
                    # Keep resource gates, tiny worker paths and the
                    # BZ03 savings race intact.
                    amount, = struct.unpack_from("<I", data, i+20)
                    target = 7500 if u == 188 else 1750
                    if not data[i+14] & 16 or not 100 <= amount < target or key == "BZ03":
                        continue
                    struct.pack_into("<I", result, i+20, target)
                    count["gas" if u == 188 else "minerals"] += 1
                elif (p+1 in guards and u in TROOPS and data[i+14] & 2 and
                      not (data[i+26] & 24) and data[i+17] > 75):
                    result[i+17] = 75
                    count["guards"] += 1
        start += len(section)
    if not count["ai"] and not count["guards"]:
        raise ValueError("No encounter setting for " + key)
    if bool(guards) != bool(count["guards"]):
        raise ValueError("No eligible starting defenders in " + key)
    return bytes(result), count


def catalog():
    for key in MAPS:
        source = scenario(key)
        for views in ([False, True] if key in RESTORE else [False]):
            base = regular(key, source, views)
            changed, count = easy(key, base)
            if changed == base:
                raise ValueError("Indistinguishable difficulties in " + key)
            yield dict(map=key, views=int(views), guard_slots=",".join(map(str, GUARDS.get(key, []))),
                       ai=count["ai"], guards=count["guards"], minerals=count["minerals"], gas=count["gas"],
                       regular_sha256=sha256(base).hexdigest(), scenario_sha256=sha256(changed).hexdigest(),
                       map_sha256=staged_hash(key, changed))


if __name__ == "__main__":
    rows = list(catalog())
    if len(rows) != len(MAPS) + len(RESTORE):
        raise ValueError("Missing difficulty entries")
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=list(rows[0]), delimiter="\t", lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    (ROOT / "route" / "difficulty.tsv").write_bytes(buf.getvalue().encode("ascii"))
    print(len(rows), "verified combinations")
    for field in ("ai", "guards", "minerals", "gas"):
        group = [r[field] for r in rows if not r["views"]]
        print(field, sum(group), "in", sum(bool(n) for n in group), "maps")
