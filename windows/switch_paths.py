"""Audit switch prerequisites for original human victory and defeat records.

This is a structural screen. A possible producer can still be unreachable in a
real game. Report actual sightings separately from the static relationships.
"""
from collections import defaultdict, deque
import csv
import io
from scenario import MAPS, ROOT, actions, conditions, scenario, triggers


def records_for(source):
    records = {i: t for i, t in enumerate(triggers(source), 1)
               if not t[2368] & 8 and any(t[2372:2399])}
    producers = defaultdict(set)
    required = defaultdict(set)
    for index, record in records.items():
        for command in actions(record):
            if command[7] == 13 and command[8] in (4, 6, 11):
                producers[command[5]].add(index)
        for condition in conditions(record):
            if condition[5] == 11 and condition[4] == 2:
                required[index].add(condition[6])
    return records, producers, required


def paths(mission, source, ends):
    records, producers, required = records_for(source)
    # Least fixed point of positive switch prerequisites, starting with the
    # default clear state. Ignore all other conditions, so a positive finding
    # can rule out an impossible switch chain but cannot prove reachability.
    possible = set()
    while True:
        before = len(possible)
        for flag, writers in producers.items():
            if any(required[i] <= possible for i in writers):
                possible.add(flag)
        if len(possible) == before:
            break
    for index, outcome in ends.items():
        if index not in records:
            raise ValueError(f"{mission} missing outcome record {index}")
        pending, checked, switches, missing = deque([index]), set(), set(), set()
        while pending:
            node = pending.popleft()
            if node in checked:
                continue
            checked.add(node)
            for flag in required[node]:
                switches.add(flag)
                if flag not in possible:
                    missing.add(flag)
                pending.extend(producers[flag])
        checked.discard(index)
        direct = required[index] - possible
        yield dict(id=mission, outcome=outcome, record=index, prerequisite_records=checked,
                   switches=switches, blocked_required=direct, inspect_alternatives=missing - direct)


def collect():
    ends = defaultdict(dict)
    with (ROOT / "route" / "records.tsv").open(encoding="utf8") as stream:
        for row in csv.DictReader(stream, delimiter="\t"):
            if row["outcome"]:
                ends[row["map"]][int(row["record"])] = row["outcome"]
    return [row for m in MAPS for row in paths(m, scenario(m), ends[m])]


if __name__ == "__main__":
    rows = collect()
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=list(rows[0]), delimiter="\t", lineterminator="\n")
    writer.writeheader()
    for row in rows:
        writer.writerow({k: ",".join(map(str, sorted(v))) if isinstance(v, set) else v for k, v in row.items()})
    (ROOT / "evidence" / "switch-paths.tsv").write_bytes(out.getvalue().encode("utf8"))
    print(len(rows), "human outcomes,", sum(bool(r["switches"]) for r in rows), "with switch prerequisites")
    for row in rows:
        if row["blocked_required"] or row["inspect_alternatives"]:
            print(row["id"], row["outcome"], row["record"], row["blocked_required"], row["inspect_alternatives"])
