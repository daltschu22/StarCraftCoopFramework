"""Check that removing diagnostic inputs leaves the actual playable scenario."""
import csv
import hashlib
import json
from pathlib import Path
import struct
import sys

from fixture import arrange
from scenario import LOCAL, ROOT, read, scenario, sections


def compare(mission, file):
    path = Path(file).resolve(strict=True)
    if not path.is_relative_to(LOCAL) or not path.name.startswith("mission."):
        raise ValueError("Expected a local map staged by the launcher")
    playable = read(path)
    original = scenario(mission)
    if original == playable:
        raise ValueError("Expected a verified compatibility copy")
    with (ROOT / "evidence" / "inputs.tsv").open(encoding="utf8") as f:
        rows = [r for r in csv.DictReader(f, delimiter="\t") if r["map"] == mission and r["compatibility"]]
    if not rows or len({r["compatibility"] for r in rows}) != 1:
        raise ValueError("Missing or inconsistent correction in input inventory")
    for row in rows:
        case = row["case"]
        data = arrange(original, mission, case)
        if hashlib.sha256(data).hexdigest() != row["scenario_sha256"]:
            raise ValueError(f"Stale input inventory for {mission} {case}")
        # The corrected missions have only leading diagnostic records.
        # Preserve all other sections, the record order and any real fix.
        restored = bytearray()
        for name, body in sections(data):
            if name == b"TRIG":
                body = body[2400 * int(row["added_drivers"]):]
            restored += struct.pack("<4sI", name, len(body)) + body
        if restored != playable:
            raise ValueError(f"Diagnostic and playable scenarios disagree for {mission} {case}")
    return dict(scenario=hashlib.sha256(playable).hexdigest(), correction=rows[0]["compatibility"],
                cases=len(rows))


if __name__ == "__main__":
    print(json.dumps(compare(*sys.argv[1:])))
