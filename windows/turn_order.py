"""Find switch writes between the two players' evaluations of a shared rule.

Screen the original pack, starting at human victory and defeat triggers and
following positive switch prerequisites. A candidate still needs a live check.
"""
from collections import Counter, defaultdict
import csv
import io

from scenario import MAPS, ROOT, actions, scenario, sections
from switch_paths import paths, records_for


def scan(mission, data, human, ends):
    records, writers, needs = records_for(data)
    parts = dict(sections(data))
    first, second = sorted(int(MAPS[mission][key + "_slot"]) - 1 for key in ("first", "second"))
    # Consider the writer's first active owner assuming the same conditions
    # for each player. Player-specific conditions and busy waits can change it.
    def owner(record):
        for slot, kind in enumerate(parts[b"OWNR"][:8]):
            if kind in (5, 6) and any(record[2372 + p] for p in (slot, 17, 18 + parts[b"FORC"][slot])):
                return slot
        return None

    downstream = defaultdict(set)
    for path in paths(mission, data, ends):
        for n in {path["record"], *path["prerequisite_records"]}:
            downstream[n].add(path["record"])
    for reader in sorted(downstream):
        if human.get(reader) != "12":
            continue
        waits = sum(a[7] in (4, 7) for a in actions(records[reader]))
        for flag in sorted(needs[reader]):
            for writer in sorted(writers[flag]):
                slot = owner(records[writer])
                if slot is None or not (first, reader) < (slot, writer) < (second, reader):
                    continue
                yield dict(map=mission, first_slot=first + 1, second_slot=second + 1,
                           writer=writer, writer_slot=slot + 1, switch=flag, reader=reader,
                           reader_action=ends.get(reader, "intermediate"), waits_or_transmissions=waits,
                           downstream=",".join(map(str, sorted(downstream[reader]))))


def collect():
    human, ends = defaultdict(dict), defaultdict(dict)
    with (ROOT / "route" / "records.tsv").open(encoding="utf8") as stream:
        for row in csv.DictReader(stream, delimiter="\t"):
            n, m = int(row["record"]), row["map"]
            human[m][n] = row["roles"]
            if row["outcome"]:
                ends[m][n] = row["outcome"]
    for mission in MAPS:
        if not ends[mission]:
            raise ValueError("Missing endings for " + mission)
        yield from scan(mission, scenario(mission), human[mission], ends[mission])


if __name__ == "__main__":
    rows = list(collect())
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=list(rows[0]), delimiter="\t", lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    (ROOT / "evidence" / "turn-order.tsv").write_bytes(out.getvalue().encode("utf8"))
    print(len(MAPS), "maps checked,", len(rows), "candidate writes on", len({r["map"] for r in rows}), "maps")
    print("Affected readers with waits", dict(Counter(r["reader_action"] for r in rows
                                                      if r["waits_or_transmissions"])))
    for row in rows:
        if row["waits_or_transmissions"]:
            print(row["map"], row["writer"], "->", row["reader"], row["reader_action"], row["downstream"])
