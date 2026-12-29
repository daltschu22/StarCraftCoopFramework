"""Compare the installed solo campaign and the unmodified two-player pack.

Only identifiers and measurements leave the process. In particular, tables
contain no dialogue, images, audio, movies, terrain or trigger bodies.
"""
import csv
import hashlib
import io
import re
import struct
import sys
import unicodedata

from balance import MOBILE, WORKERS, placement, limits
from original import INSTALL, campaign, mapping
from scenario import MAPS, ROOT, actions, conditions, scenario, sections, triggers


def counts(values):
    return ",".join(map(str, values))


def timers(f):
    # Preserve distinct positive reset values. Several co-op maps start
    # the same timer on both commanders' turns.
    return counts(sorted({a[3] for t in f.records if not t[2368] & 8 for a in actions(t)
                          if a[7:9] == (14, 7) and a[3] > 0}))


def write(name, rows):
    buf = io.StringIO()
    out = csv.DictWriter(buf, fieldnames=list(rows[0]), delimiter="\t", lineterminator="\n")
    out.writeheader()
    out.writerows(rows)
    (ROOT / "evidence" / (name + ".tsv")).write_bytes(buf.getvalue().encode("utf8"))


def indexed(t):
    # Keep disabled action positions in the numbering. The in-game cursor
    # refers to the complete record even if some actions were disabled.
    for j in range(64):
        a = struct.unpack_from("<IIIIIIHBBBBH", t, 320 + 32 * j)
        if not a[7]:
            break
        if not a[9] & 2:
            yield j + 1, a


def clean(text):
    try:
        line = text.decode("utf8")
    except UnicodeDecodeError:
        line = text.decode("cp1252", "replace")
    # Color/alignment controls, line wrapping and case have no bearing
    # on word identity. Digits and word order are significant.
    line = unicodedata.normalize("NFKC", line).casefold()
    return " ".join(re.findall(r"[^\W_]+", line))


class Mission:
    def __init__(self, data):
        self.chunks = d = dict(sections(data))
        self.slots = [i for i, owner in enumerate(d[b"OWNR"][:8]) if owner == 6]
        self.records = list(triggers(data))
        self.strings = d.get(b"STRx", d.get(b"STR "))
        self.width = 4 if b"STRx" in d else 2
        self.brief = [a for t in triggers(data, b"MBRF") for a in actions(t)]
        self.size = struct.unpack("<HH", d[b"DIM "])
        self.tiles = struct.unpack("<" + str(self.size[0] * self.size[1]) + "H", d[b"MTXM"])
        units = d[b"UNIT"]
        self.units = [(units[i + 16], struct.unpack_from("<H", units, i + 8)[0],
                       struct.unpack_from("<HH", units, i + 4)) for i in range(0, len(units), 36)]
        self.dynamic = {a[5] for t in self.records for a in actions(t) if a[7] == 38}

    def text(self, n):
        if not n:
            return b""
        s, w = self.strings, self.width
        pos = int.from_bytes(s[n*w:(n+1)*w], "little")
        if n > int.from_bytes(s[:w], "little") or not 0 < pos < len(s):
            raise ValueError("Invalid scenario string reference")
        return s[pos:s.index(b"\0", pos)]

    def briefing(self):
        cues = [a for a in self.brief if a[7] in (3, 4, 8)]
        return ([(a[7], clean(self.text(a[1]))) for a in cues],
                [self.voice(a) for a in cues if a[2]],
                [(a[7], a[3], a[5], a[8]) for a in self.brief if a[7] in (1, 3, 8)],
                [(a[7], a[6], a[4]) for a in self.brief if a[7] in (5, 6, 7, 8)])

    def voice(self, a):
        return self.text(a[2]).lower().replace(b"/", b"\\").split(b"\\")[-1].rsplit(b".", 1)[0]

    def center(self, zone):
        table = self.chunks[b"MRGN"]
        if not 1 <= zone <= len(table) // 20:
            raise ValueError("Invalid camera target")
        x, y, r, b = struct.unpack_from("<4I", table, (zone-1)*20)
        return (x + r) // 2, (y + b) // 2

    def stream(self, slot):
        owners = (slot, 17, 18 + self.chunks[b"FORC"][slot])
        for n, t in enumerate(self.records, 1):
            if t[2368] & 8 or not any(t[2372 + i] for i in owners):
                continue
            if any(cond[5] == 23 for cond in conditions(t)):
                continue
            for pos, a in indexed(t):
                yield n, pos, a

    def presentation(self, slot):
        cues = []
        for n, pos, a in self.stream(slot):
            k = a[7]
            if k in (7, 9, 12) and a[1]:
                category = "orders" if k == 12 else "line"
                value = clean(self.text(a[1]))
                if value:
                    cues.append((category, value, n, pos))
            if k in (7, 8) and a[2]:
                cues.append(("wav", self.voice(a), n, pos))
            if k in (10, 28):
                cues.append(("camera" if k == 10 else "ping", self.center(a[0]), n, pos))
        return cues


def inventory(m, idx, filename, ref, orig, coop, details):
    if len(orig.slots) != 1 or coop.slots != [int(MAPS[m][r + "_slot"]) - 1 for r in ("first", "second")]:
        raise ValueError("Unexpected commander slots in " + m)
    views = [(orig, orig.slots[0]), *((coop, slot) for slot in coop.slots)]
    base, one, two = [f.presentation(slot) for f, slot in views]
    briefing = list(zip(orig.briefing(), coop.briefing(), strict=True))
    same = [int(a == b) for a, b in briefing]
    old, new = briefing[2]
    durations = ([abs(a[1] - b[1]) for a, b in zip(old, new)]
                 if [x[0] for x in old] == [x[0] for x in new] else None)
    same_size = orig.size == coop.size
    row = dict(map=m, index=idx, source=filename, original_slot=orig.slots[0] + 1,
               size_equal=int(same_size), tileset_equal=int(orig.chunks[b"ERA "] == coop.chunks[b"ERA "]),
               changed_tiles=sum(a != b for a, b in zip(orig.tiles, coop.tiles)) if same_size else "",
               brief_words=same[0], brief_wavs=same[1], brief_timing=same[2], brief_portraits=same[3],
               brief_max_ms=max(durations) if durations else "", solo_clock_s=timers(orig), coop_clock_s=timers(coop))
    for category in ("camera", "line", "wav", "orders", "ping"):
        streams = [[(value, n, pos) for label, value, n, pos in cues if label == category]
                   for cues in (base, one, two)]
        before, left, right = streams
        # Match repeated cues one at a time, independently per commander.
        # These are counts in the scripts, not a timeline or proof of play.
        available = [side.copy() for side in (left, right)]
        missing = [0, 0]
        for value, n, pos in before:
            matches = []
            for side, candidates in enumerate(available):
                hit = next((item for item in candidates if item[0] == value), None)
                if hit:
                    candidates.remove(hit)
                else:
                    missing[side] += 1
                matches.append(hit)
            if category == "camera" or not all(matches):
                def address(hit):
                    return f"{hit[1]}/{hit[2]}" if hit else ""
                zone = dict(indexed(orig.records[n-1]))[pos][0] if category == "camera" else None
                details.append(dict(map=m, kind=category, original=f"{n}/{pos}",
                    first=address(matches[0]), second=address(matches[1]), region=zone or "",
                    moved_by_script=int(zone in orig.dynamic) if zone else ""))
        row[category] = counts(map(len, streams))
        row[category + "_missing"] = counts(missing)
        row[category + "_added"] = counts(map(len, available))
    # Unit counts describe map placement only, before transports and
    # triggers. They exclude unplayable markers and hidden ammunition.
    layouts = [placement(f.units, slot) for f, slot in views]
    for key in ("workers", "mobile", "bases", "defenses"):
        row[key] = counts(p[key] for p in layouts)
    for key, group in (("computer_workers", WORKERS), ("computer_mobile", MOBILE)):
        # Computer slots include allies and neutral actors. This column
        # is not a measure of the enemy's army strength.
        row[key] = counts(sum(unit in group and f.chunks[b"OWNR"][p] == 5
                              for p, unit, _ in f.units) for f in (orig, coop))
    for key, slot_limits in zip(("unit_rules", "upgrade_rules", "tech_rules"),
                                zip(*(limits(f.chunks, slot) for f, slot in views), strict=True), strict=True):
        row[key] = counts(sum(a != b for a, b in zip(slot_limits[0], role)) for role in slot_limits[1:])
    for key, kind in (("pause", 5), ("transmission", 7), ("move_region", 38)):
        row[key] = counts(sum(a[7] == kind for _, _, a in f.stream(slot)) for f, slot in views)
    row["original_sha256"] = hashlib.sha256(ref).hexdigest()
    row["coop_sha256"] = MAPS[m]["scenario_sha256"]
    return row


def compare(install=INSTALL):
    rows, details = [], []
    with campaign(install) as mission:
        for m, i in mapping():
            name, data = mission(i)
            solo, coop = Mission(data), Mission(scenario(m))
            if m.startswith("BZ04"):
                for mode in (solo, coop):
                    if sum(p in mode.slots and u == 130 for p, u, xy in mode.units) != i - 52:
                        raise ValueError("Wrong captured centers in " + m)
            if m in ("BT05a", "BT05b") and not name.endswith(m[-1]):
                raise ValueError("Wrong branch in " + m)
            rows.append(inventory(m, i, name, data, solo, coop, details))
        tutorial, _ = mission(1)
    if (len(rows) != len(MAPS) or {r["map"] for r in rows} != MAPS.keys() or
            {r["index"] for r in rows} != set(range(2, 65))):
        raise ValueError("Incomplete campaign comparison")
    print(len(rows), "map pairs across 63 installed missions. Excluded", tutorial)
    for label in ("brief_words", "brief_wavs", "brief_timing", "brief_portraits", "size_equal", "tileset_equal"):
        print(label, sum(r[label] for r in rows), "match")
    for k in ("camera", "line", "wav", "orders", "ping"):
        diff = [r["map"] for r in rows if r[k + "_missing"] != "0,0"]
        print(k, "unmatched in", len(diff), "pairs")
    return rows, details


if __name__ == "__main__":
    from pathlib import Path
    rows, details = compare(Path(sys.argv[1]) if len(sys.argv) > 1 else INSTALL)
    write("single-player", rows)
    write("scene-differences", details)
