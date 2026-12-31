"""Join the read-only probe's two agreed tables to the audited co-op catalog.

Indices are candidates for display and comparison only. Route using the pack map ID.
"""
import csv
import hashlib
import io
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2] / 'route'
TABLE_SHA = 'bcaa2b140afbc1edc8b75aeb1f82363c4583b393d8fa3f17c92e4be027ed2d6a'


def table(path):
    lines = Path(path).read_text(encoding='utf-8-sig')
    if hashlib.sha256(lines.encode()).hexdigest() != TABLE_SHA:
        sys.exit('Unrecognized campaign layout. Inspect the new table first.')
    return list(csv.DictReader(io.StringIO(lines), delimiter='\t'))


def catalog(name):
    with (ROOT / name).open(encoding='utf-8') as f:
        return list(csv.DictReader(f, delimiter='\t'))


def build(native):
    # Model mission order only. No assumptions about file order inside variant groups.
    stages = {}
    for ep in ('T','Z','P','BP','BT','BZ'):
        rows = [r for r in native if r['episode'] == ep]
        sequence = []
        for row in rows:
            if row['interlude'] != '0':
                sequence[-1][1] = row['interlude']
            else:
                sequence.append([row['index'], ''])
        # The extra initial Terran entry is presumed to be the tutorial.
        if ep == 'T':
            sequence.pop(0)
        count = 8 if ep in ('BP','BT') else 10
        labels = [f'{ep}{n:02d}' for n in range(1, count + 1)]
        if ep == 'BZ':
            labels.insert(9, 'BZbonus')
        for label in labels:
            index, after = sequence.pop(0)
            size = {'BZ04': 6, 'BT05': 2}.get(label, 1)
            if size > 1:
                last, after = sequence[size - 2]
                index += '-' + last
                del sequence[:size - 1]
            stages[label] = (index, after)
        if sequence:
            sys.exit(f'Unmatched entries in {ep}')
    events = {e['to']: e['meaning'] for e in catalog('events.tsv')}
    visits, splits = set(), set()
    for m in catalog('maps.tsv'):
        key = m['id']
        stage = key[:4] if key.startswith(('BT05','BZ04')) else key
        index, after = stages[stage]
        visits.add(stage)
        first = second = ''
        if stage == 'BZ04':
            first, second = re.fullmatch(r'P4=(\d+) P8=(\d+)', events[key]).groups()
            splits.add((int(first), int(second)))
        yield key, stage, index, first, second, after
    if visits != set(stages) or splits != {(x,y) for x in range(6) for y in range(6-x)}:
        sys.exit('Incomplete stage or ownership mapping')


def main():
    if len(sys.argv) != 3:
        sys.exit('Usage: python investigation/probe/link_campaign.py x86.tsv x86_64.tsv')
    native = table(sys.argv[1])
    if native != table(sys.argv[2]):
        sys.exit('Architecture tables disagree')
    rows = list(build(native))
    if len(rows) != 78 or len({r[0] for r in rows}) != 78:
        sys.exit('Unexpected co-op catalog')
    w = csv.writer(sys.stdout, delimiter='\t', lineterminator='\n')
    w.writerow(['map','stage','candidate_indices','p4_centers','p8_centers','after_marker'])
    w.writerows(rows)


if __name__ == '__main__':
    main()
