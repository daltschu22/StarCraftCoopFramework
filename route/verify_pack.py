"""Verify all campaign maps without extracting or launching them. Python 3."""
import csv
import hashlib
from pathlib import Path
import sys
import zipfile

if len(sys.argv) != 2:
    sys.exit("usage: python3 verify_pack.py CoopCampaign_v1.2.3.35.zip")
with Path(__file__).with_name('maps.tsv').open(encoding='utf-8') as stream:
    expected = {m['relative_path']: m for m in csv.DictReader(stream, delimiter='\t')}
seen = set()
with zipfile.ZipFile(sys.argv[1]) as archive:
    for entry in archive.infolist():
        if not entry.filename.lower().endswith(('.scm', '.scx')):
            continue
        path = entry.filename.removeprefix('CoopCampaign_v1.2.3/')
        if path in seen or path not in expected:
            sys.exit('Duplicate or unrecognized map ' + path)
        seen.add(path)
        digest = hashlib.sha256()
        with archive.open(entry) as member:
            for part in iter(lambda: member.read(1024 * 1024), b''):
                digest.update(part)
        if digest.hexdigest() != expected[path]['map_sha256']:
            sys.exit('Different map bytes in ' + path)
missing = sorted(set(expected) - seen)
if missing:
    sys.exit('Missing map ' + missing[0])
print(f'{len(seen)} campaign files match maps.tsv')
