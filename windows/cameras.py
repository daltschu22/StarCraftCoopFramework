"""Restore selected view cues in the user's temporary mission only.

Coordinates, timers and dialogue remain in the supplied maps. The solo
comparison verifies the corresponding camera action and target for every
change. Positions below are one-based, before any insertions.
"""
import hashlib
import struct
import tempfile
from pathlib import Path

from inventory import record_id
from scenario import (CHK, H, LOCAL, MAPS, PACK, archive, c, check, lib, prepare,
                      read, scenario, sections, triggers)

# Each tuple names the pack record, original solo record and
# (action position, location, enable an existing action) in the pack.
RESTORE = {
    "Z04": [(2, 2, [(17, 1, False), (8, 2, False)]),
            (8, 2, [(16, 1, False), (8, 2, False)])],
    "P01": [(2, 2, [(1, 1, False)]), (4, 5, [(5, 3, False)]), (8, 9, [(2, 5, False)])],
    "P10": [(2, 2, [(4, 3, True), (2, 2, True)])],
    "BP01": [(87, 15, [(9, 22, True)])],
    "BP04": [(5, 5, [(2, 5, True)])],
}


def adjust(m, data):
    if hashlib.sha256(data).hexdigest() != MAPS[m]["scenario_sha256"]:
        raise ValueError("Unexpected source scenario for " + m)
    records = list(triggers(data))
    for n, _, cues in RESTORE[m]:
        t = bytearray(records[n - 1])
        for pos, loc, enable in cues:
            start = 320 + (pos - 1) * 32
            if enable:
                if (t[start+26] != 10 or not (t[start+28] & 2)
                        or struct.unpack_from("<I", t, start)[0] != loc):
                    raise ValueError("Missing disabled view cue")
                t[start+28] &= ~2
            else:
                if any(t[2336:2368]):
                    raise ValueError("No spare action slot for camera")
                t[start+32:2368] = t[start:2336]
                t[start:start+32] = struct.pack("<I22xB5x", loc, 10)
        records[n - 1] = bytes(t)
    output = bytearray()
    for name, body in sections(data):
        if name == b"TRIG":
            body = b"".join(records)
        output += struct.pack("<4sI", name, len(body)) + body
    return bytes(output)


def playable(m, data):
    from fixture import common_intro
    result = adjust(m, data)
    if m != "P10":
        return result
    extra = common_intro(next(triggers(result)))
    return b"".join(struct.pack("<4sI", name, len(body)) + body
                    for name, chunk in sections(result)
                    for body in [extra + chunk if name == b"TRIG" else chunk])


def staged_hash(m, data):
    with tempfile.TemporaryDirectory(dir=LOCAL, prefix="view-check-") as folder:
        file, _ = prepare(Path(folder) / "map", PACK, m, MAPS[m]["map_sha256"])
        with archive(file, write=True) as handle:
            f = H()
            check(lib.SFileCreateFile(handle, CHK, 0, len(data), 0, 0x80000200, c.byref(f)))
            try:
                check(lib.SFileWriteFile(f, data, len(data), 2))
            finally:
                check(lib.SFileFinishFile(f))
        if read(file) != data:
            raise ValueError("Different staged view scenario")
        return hashlib.sha256(file.read_bytes()).hexdigest()


def catalog(install):
    from original import campaign, mapping
    from scenes import Mission, indexed
    rows = []
    with campaign(install) as mission:
        for m, edits in RESTORE.items():
            solo = Mission(mission(dict(mapping())[m])[1])
            data = scenario(m)
            old, new = Mission(data), Mission(adjust(m, data))
            result = playable(m, data)
            digest = hashlib.sha256(result).hexdigest()
            map_hash = staged_hash(m, result)
            if (old.chunks.keys() != new.chunks.keys() or
                    any(old.chunks[k] != new.chunks[k] for k in old.chunks if k != b"TRIG")):
                raise ValueError("Camera edits changed a different section")
            for before, after in zip(old.records, new.records, strict=True):
                if (before[:320] != after[:320] or before[2368:] != after[2368:] or
                        [a for _, a in indexed(before) if a[7] != 10] !=
                        [a for _, a in indexed(after) if a[7] != 10]):
                    raise ValueError("Camera edits changed gameplay")
            for n, original, cues in edits:
                a, b = old.records[n-1], new.records[n-1]
                views = [(pos, x[0]) for pos, x in indexed(b) if x[7] == 10]
                reference = [x[0] for _, x in indexed(solo.records[original-1]) if x[7] == 10]
                if ([loc for _, loc in views] != reference or len(reference) != len(cues)
                        or any(solo.center(loc) != new.center(loc) for loc in reference)):
                    raise ValueError("Unexpected camera sequence for " + m)
                rows.append(dict(map=m, record=n, solo_record=original, source=record_id(a),
                    signature=record_id(b), targets=",".join(f"{pos}/{loc}" for pos, loc in views),
                    scenario_sha256=digest, map_sha256=map_hash))
    return rows


def targets():
    from scenes import Mission, indexed
    result = {}
    for m, edits in RESTORE.items():
        game = Mission(scenario(m))
        regions = {loc: game.center(loc) for _, _, cues in edits for _, loc, _ in cues}
        # P10 later moves an opening target during its finale. Require
        # the measurement to precede that record on both commanders.
        movers = [(i, a[5]) for i, record in enumerate(game.records, 1)
                  for _, a in indexed(record) if a[7] == 38 and a[5] in regions]
        if set(movers) != ({(6, 2)} if m == "P10" else set()):
            raise ValueError("Unexpected moving target")
        result[m] = dict(size=[n * 32 for n in game.size], slots=game.slots, regions=regions,
                         movers=dict((loc, record) for record, loc in movers))
    return result


if __name__ == "__main__":
    import csv
    import io
    import json
    import sys
    from original import INSTALL
    from scenario import ROOT
    if sys.argv[1:] == ["--targets"]:
        print(json.dumps(targets()))
        sys.exit(0)
    rows = catalog(Path(sys.argv[1]) if len(sys.argv) > 1 else INSTALL)
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=list(rows[0]), delimiter="\t", lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    (ROOT / "route" / "views.tsv").write_bytes(buf.getvalue().encode("ascii"))
    print(len(rows), "records across", len(RESTORE), "maps checked against solo cues")
