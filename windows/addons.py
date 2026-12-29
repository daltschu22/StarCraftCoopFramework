"""Optional, read-only comparison of the two user-supplied difficulty add-ons.

No alternate maps, scripts, audio or asset data are needed to build or play.
Publish counts only. Use the installed solo campaign as an independent reference.
"""
from collections import Counter
from pathlib import Path
import re
import struct
import subprocess
import tempfile
from zipfile import ZipFile

from balance import BASES, DEFENSE, MINERALS
from original import campaign, digest, mapping
from scenario import LOCAL, MAPS, conditions, read, scenario
from scenes import Mission, indexed, write

EASY = "EvenEasierMode.zip"
BALANCED = "Starcraft_Co-Op_Campaign.rar"
SOURCES = {
    EASY: "65bd70e45b76e654d312e3624f50110507c9aac0b67109bc44e5ba5085b60559",
    BALANCED: "76ace714da57e6e619eb256be20e40ff3ac0c2ba00729d05ee936bf8aa4fbcd9",
}


def balanced_maps(path):
    names = subprocess.check_output(["tar.exe", "-tf", str(path)]).decode().splitlines()
    result = {}
    extras = []
    for name in names:
        part = Path(name).name
        if not part.endswith(".scm"):
            continue
        if "UNUSED" in part:
            extras.append(part)
            continue
        match = re.fullmatch(r"(terran|zerg|protoss)coop(\d\d)\.scm", part)
        if not match:
            raise ValueError("Unknown entry")
        episode, n = match[1][0].upper(), int(match[2])
        if episode == "T":
            n -= int(n > 7) + int(n > 10)
        key = f"{episode}{n:02}"
        if key in result:
            raise ValueError("Duplicate mission")
        result[key] = name
    if set(result) != {m for m in MAPS if not m.startswith("B")} or len(extras) != 2:
        raise ValueError("Expected 30 campaign missions and two unused extras")
    return result


def materialize(file, data):
    # Write one known MPQ to a private temp path. No archive-supplied path
    # is ever given to the filesystem.
    if len(data) > 32 << 20 or not data.startswith(b"MPQ\x1a"):
        raise ValueError("Unexpected map container")
    file.write_bytes(data)
    return read(file)


def scripts(m):
    # Count enabled Run AI Script / Run AI Script At Location actions.
    # This includes utility orders, not only the enemy's base behavior.
    return Counter(a[5] for t in m.records if not t[2368] & 8 and
                   not any(c[5] == 23 for c in conditions(t))
                   for _, a in indexed(t) if a[7] in (15, 16))


def masked(t):
    data = bytearray(t)
    for position, a in indexed(t):
        if a[7] in (15, 16):
            pos = 320 + 32 * (position - 1) + 20
            data[pos:pos+4] = bytes(4)
    return bytes(data)


def resources(m):
    rows = m.chunks[b"UNIT"]
    result = {}
    for offset in range(0, len(rows), 36):
        x, y, u = struct.unpack_from("<HHH", rows, offset + 4)
        if u not in MINERALS | {188}:
            continue
        raw, = struct.unpack_from("<I", rows, offset + 20)
        if not rows[offset + 14] & 16:
            raise ValueError("Resource placement has no explicit amount")
        result[x, y, u] = raw
    return result


def cash_rules(m):
    # Check resource setters, deposits, and resource conditions together
    # with their owners and prerequisites. Keep positions for timing.
    for n, t in enumerate(m.records):
        tests = list(conditions(t))
        edits = [(p, a) for p, a in indexed(t) if a[7] in (26, 52)]
        if edits or any(c[5] in (4, 10, 20) for c in tests):
            yield n, t[2368:], tests, edits


def economy(m, base, variant):
    before, after = resources(base), resources(variant)
    if before.keys() != after.keys():
        raise ValueError("Changed resource placement in " + m)
    hubs = [(p, cx, cy) for p, u, (cx, cy) in base.units if u in BASES]
    changes = Counter()
    shifts = Counter()
    for (x, y, u), amount in before.items():
        other = after[x, y, u]
        if amount == other:
            continue
        nearby = [p for p, cx, cy in hubs if (x-cx)**2 + (y-cy)**2 <= (12*32)**2]
        human = any(p in base.slots for p in nearby)
        ai = any(p < 8 and base.chunks[b"OWNR"][p] == 5 for p in nearby)
        where = "both" if human and ai else "player" if human else "computer" if ai else "other"
        kind = "gas" if u == 188 else "minerals"
        changes[kind, where] += 1
        changes[kind, "delta"] += other - amount
        changes[kind, "reduced"] += int(other < amount)
        shifts[kind, amount, other] += 1
    totals = dict(map=m, resource_rules_equal=int(list(cash_rules(base)) == list(cash_rules(variant))),
                  bank_actions=sum(a[7] == 26 for t in base.records for _, a in indexed(t)),
                  deposit_actions=sum(a[7] == 52 for t in base.records for _, a in indexed(t)))
    for kind in ("minerals", "gas"):
        for place in ("player", "computer", "both", "other", "delta", "reduced"):
            totals[kind + "_" + place] = changes[kind, place]
        totals[kind + "_amounts"] = ",".join(f"{a}>{b}x{n}" for (k, a, b), n in sorted(shifts.items()) if k == kind)
    return totals


def compare(m, edition, original, base, alt):
    first, second = base.slots
    if [first, second] != [int(MAPS[m][p + "_slot"]) - 1 for p in ("first", "second")]:
        raise ValueError("Catalog and base slots differ")
    old, current, other = map(scripts, (original, base, alt))
    delta = Counter(base.units) - Counter(alt.units)
    added = Counter(alt.units) - Counter(base.units)
    nodes, after = resources(base), resources(alt)
    changes = [key[2] for key, value in nodes.items() if key in after and after[key] > value]
    before_text, before_voices = base.briefing()[:2]
    after_text, after_voices = alt.briefing()[:2]
    return dict(
        map=m, edition=edition, slots_equal=int(base.slots == alt.slots),
        title_equal=int(base.title == alt.title), terrain_equal=int(base.tiles == alt.tiles),
        briefing_words_equal=int(before_text == after_text), briefing_voice_names_equal=int(before_voices == after_voices),
        solo_ai_actions=old.total(), base_ai_actions=current.total(), variant_ai_actions=other.total(),
        base_matches_solo=(old & current).total(), variant_matches_solo=(old & other).total(),
        ai_removed=(current - other).total(), ai_added=(other - current).total(),
        other_trigger_bytes_equal=int([masked(t) for t in base.records] == [masked(t) for t in alt.records]),
        defenses_removed=sum(n for (_, u, _), n in delta.items() if u in DEFENSE),
        other_placements_removed=sum(n for (_, u, _), n in delta.items() if u not in DEFENSE),
        placements_added=added.total(), mineral_fields_increased=sum(u in MINERALS for u in changes),
        geysers_increased=changes.count(188), changed_resource_sites=len(nodes.keys() ^ after.keys()))


def edition(data):
    m = Mission(data)
    title_id, = struct.unpack_from("<H", m.chunks[b"SPRP"])
    m.title = m.text(title_id)
    return m


def inventory(source=LOCAL / "addons"):
    for filename, expected in SOURCES.items():
        if digest(source / filename) != expected:
            raise ValueError("Wrong comparison archive: " + filename)
    archive = source / BALANCED
    balanced = balanced_maps(archive)
    with (campaign() as solo, ZipFile(source / EASY) as easy,
          tempfile.TemporaryDirectory(dir=LOCAL, prefix="addon-audit-") as directory):
        file = Path(directory) / "check.scm"
        if sum(name.endswith((".scm", ".scx")) for name in easy.namelist()) != len(MAPS):
            raise ValueError("Unexpected Even Easier map count")
        for m, index in mapping():
            original = Mission(solo(index)[1])
            base = edition(scenario(m))
            easy_data = easy.read("EvenEasierMode/" + MAPS[m]["relative_path"])
            yield m, "even-easier", original, base, edition(materialize(file, easy_data))
            if m in balanced:
                data = subprocess.check_output(["tar.exe", "-xOf", str(archive), balanced[m]])
                yield m, "balanced", original, base, edition(materialize(file, data))


if __name__ == "__main__":
    rows, deposits = [], []
    for m, name, original, base, alt in inventory():
        rows.append(compare(m, name, original, base, alt))
        if name == "even-easier":
            deposits.append(economy(m, base, alt))
    write("addon-comparison", rows)
    write("addon-economy", deposits)
    for key in ("even-easier", "balanced"):
        subset = [r for r in rows if r["edition"] == key]
        print(key, len(subset))
        for field in list(subset[0])[2:]:
            print(field, sum(r[field] for r in subset), "across", sum(bool(r[field]) for r in subset), "maps")
