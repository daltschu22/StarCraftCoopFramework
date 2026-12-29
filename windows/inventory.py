"""Cross-check the branch table against the original scenarios. Export IDs only."""
import csv
import io
from pathlib import Path
import struct
from scenario import ROOT, MAPS, actions, scenario, sections, triggers

def record_id(t):
    data = bytearray(t[:2368])
    for pos in range(320, 2368, 32):
        if data[pos + 26] in (4, 7, 10):
            data[pos + 28] &= 0xfe
    value = 2166136261
    for byte in data:
        value = ((value ^ byte) * 16777619) & 0xffffffff
    return f"{value:08x}"


def catalog():
    with (ROOT / "route" / "events.tsv").open(encoding="utf8") as data:
        events = list(csv.DictReader(data, delimiter="\t"))
    seen, rows = set(), []
    for mission, meta in MAPS.items():
        data = scenario(mission)
        records = list(triggers(data))
        chunks = dict(sections(data))
        forces = chunks[b"FORC"]
        human = [int(meta[p + "_slot"]) - 1 for p in ["first", "second"]]
        if len(list(triggers(data, b"MBRF"))) != 1:
            raise ValueError(f"{mission} briefing count differs")
        if forces[human[0]] != forces[human[1]]:
            raise ValueError(f"{mission} commanders are on different forces")
        wins, losses = set(), set()
        refs = {}
        for n, t in enumerate(records, 1):
            key = record_id(t)
            if key in refs and refs[key] != t[:2368]:
                raise ValueError(f"Ambiguous fingerprint in {mission}")
            refs[key] = t[:2368]
            roles = "".join(str(i + 1) for i, p in enumerate(human)
                            if t[2372 + p] or t[2372 + 17] or t[2372 + 18 + forces[p]])
            if not roles or t[2368] & 8:
                continue
            kinds = set(a[7] for a in actions(t))
            if 1 in kinds:
                wins.update(roles)
            if 2 in kinds:
                losses.update(roles)
            label = "win" if 1 in kinds else "loss" if 2 in kinds else ""
            marker = ""
            for event in events:
                if event["from"] == mission and int(event["trigger_record"]) == n:
                    index = (int(event["action_position"]) - 1) * 32 + 320
                    kind, string = t[index + 26], struct.unpack_from("<I", t, index + 4)[0]
                    if (kind != int(event["action"]) or string != int(event["string_id"])
                            or t[index + 28] & 2 or not any(
                                a[7] == kind and a[1] == string for a in actions(t))):
                        raise ValueError(f"{mission} invalid branch marker #{n}")
                    marker = event["to"]
                    seen.add((mission, n))
            rows.append((mission, n, roles, key, label, marker))
        if wins != set("12") or losses != set("12"):
            print(mission, "check end conditions for roles", sorted(wins), sorted(losses))
    if len(seen) != len(events):
        raise ValueError("Branch coverage is incomplete")
    return rows


if __name__ == "__main__":
    records = catalog()
    output = io.StringIO()
    writer = csv.writer(output, delimiter="\t", lineterminator="\n")
    writer.writerow(("map", "record", "roles", "signature", "outcome", "destination"))
    writer.writerows(records)
    (ROOT / "route" / "records.tsv").write_bytes(output.getvalue().encode("utf8"))
    print(len(records), "human-owned records,", sum(bool(r[-1]) for r in records), "branches")
