"""Local two-reporter rehearsal. No server, authentication or live action feed."""
import argparse
import csv
import hashlib
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import zipfile

ROUTE = Path(__file__).resolve().parent
PLANNER = ROUTE / "target" / "debug" / ("sc1-coop-route.exe" if os.name == "nt" else "sc1-coop-route")
PACK = Path.home() / "Downloads" / "CoopCampaign_v1.2.3.35.zip"
with (ROUTE / "maps.tsv").open(encoding="utf8") as f:
    MAPS = {m["id"]: m for m in csv.DictReader(f, delimiter="\t")}


def prepare(store, pack, mission, expected):
    """Stage only the selected verified member. Never install into StarCraft."""
    info = MAPS[mission]
    if expected != info["map_sha256"]:
        raise ValueError("checkpoint and map catalog disagree")
    path = store / "maps" / expected / Path(info["relative_path"]).name
    if not path.exists():
        member = "CoopCampaign_v1.2.3/" + info["relative_path"]
        with zipfile.ZipFile(pack) as archive:
            if archive.namelist().count(member) != 1:
                raise ValueError(f"missing or duplicate map {mission}")
            data = archive.read(member)
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f"archive map {mission} failed SHA-256 verification")
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
            tmp.write(data)
        try:
            os.replace(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != expected:
        raise ValueError(f"staged map {mission} failed SHA-256 verification")
    return path, digest


def decide(run, reports):
    cmd = [PLANNER, "--reports", run["mission"], run["attempt"], run["first_id"], run["second_id"]]
    for report in reports:
        cmd.extend(report)
    result = subprocess.run(list(map(str, cmd)), capture_output=True, text=True, check=False)
    if result.returncode:
        raise ValueError(result.stderr.strip() or "planner failed")
    fields = result.stdout.rstrip("\r\n").split("\t")
    sizes = {"WAIT": 1} if len(reports) == 1 else {"NEXT": 3, "END": 1, "RETRY": 1, "HOLD": 2}
    if sizes.get(fields[0]) != len(fields):
        raise ValueError("unexpected planner response")
    return fields


def current(db, name):
    row = db.execute("SELECT * FROM runs WHERE name = ?", (name,)).fetchone()
    if row is None:
        raise ValueError("unknown campaign run")
    return row


def change(db, args):
    name = args.run
    if args.command == "new":
        if not (0 < args.first < 2**63 and 0 < args.second < 2**63 and args.first != args.second):
            raise ValueError("supply two distinct positive player IDs")
        db.execute("INSERT INTO runs VALUES (?, ?, ?, 1, ?, ?, 'READY')",
                   (name, args.first, args.second, args.map, MAPS[args.map]["map_sha256"]))
    run = current(db, name)
    if args.command in ("new", "show"):
        return
    if args.command == "report":
        previous = db.execute(
            "SELECT mission, trace FROM reports WHERE run=? AND attempt=? AND player=?",
            (name, args.attempt, args.player),
        ).fetchone()
        if previous:
            if tuple(previous) == (args.map, args.trace):
                return  # Already recorded, even if a previous call committed the transition.
            raise ValueError("a recorded report cannot be changed")
    if run["state"] == "END" or (args.attempt, args.map) != (run["attempt"], run["mission"]):
        raise ValueError("finished run or stale attempt/map")
    if args.command == "retry":
        if run["state"] != "WAIT" and not run["state"].startswith("HOLD"):
            raise ValueError("manual retry requires a pending or held attempt")
        fields = ["RETRY"]
    else:
        if run["state"].startswith("HOLD"):
            raise ValueError("this attempt is closed")
        _, digest = prepare(args.store, args.pack, args.map, run["digest"])
        db.execute("INSERT INTO reports VALUES (?,?,?,?,?,?)",
                   (name, args.attempt, args.map, args.player, digest, args.trace))
        reports = db.execute(
            "SELECT player, digest, trace FROM reports WHERE run=? AND attempt=?",
            (name, args.attempt),
        ).fetchall()
        fields = decide(run, reports)
    if fields[0] in ("NEXT", "RETRY"):
        mission, digest = fields[1:] if fields[0] == "NEXT" else (run["mission"], run["digest"])
        db.execute("UPDATE runs SET attempt=attempt+1, mission=?, digest=?, state='READY' WHERE name=?",
                   (mission, digest, name))
    else:
        db.execute("UPDATE runs SET state=? WHERE name=?", (" ".join(fields), name))


def run(args):
    args.store.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(args.store / "campaigns.sqlite3")
    db.row_factory = sqlite3.Row
    try:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS runs (
              name TEXT PRIMARY KEY, first_id INTEGER, second_id INTEGER, attempt INTEGER,
              mission TEXT, digest TEXT, state TEXT
            );
            CREATE TABLE IF NOT EXISTS reports (
              run TEXT, attempt INTEGER, mission TEXT, player INTEGER, digest TEXT, trace TEXT,
              PRIMARY KEY (run, attempt, player)
            );
        """)
        # Serialize submissions, including validation of the destination before commit.
        with db:
            db.execute("BEGIN IMMEDIATE")
            change(db, args)
            row = current(db, args.run)
            mission = row["mission"]
            info = MAPS[mission]
            if row["state"] != "END":
                path, _ = prepare(args.store, args.pack, mission, row["digest"])
    finally:
        db.close()
    print(f"{args.run}  attempt {row['attempt']}  {row['state']}  {mission}  {info['title']}")
    if row["state"] != "END":
        for role in ("first", "second"):
            slot = int(info[role + "_slot"])
            print(f"  {row[role + '_id']} -> P{slot} ({info[role + '_race']}, UMS player_id {slot - 1})")
        print(path)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--store", type=Path, default=ROUTE.parent / "local" / "sessions",
                     help="private directory for checkpoints and verified maps")
    cli.add_argument("--pack", type=Path, default=PACK)
    sub = cli.add_subparsers(dest="command", required=True)
    for command in ("new", "show", "report", "retry"):
        p = sub.add_parser(command)
        p.add_argument("run")
        if command in ("report", "retry"):
            p.add_argument("attempt", type=int)
        if command != "show":
            p.add_argument("map")
        if command == "new":
            p.add_argument("first", type=int)
            p.add_argument("second", type=int)
        if command == "report":
            p.add_argument("player", type=int)
            p.add_argument("trace")
    args = cli.parse_args()
    if args.command != "show" and args.map not in MAPS:
        cli.error("unknown mission")
    try:
        run(args)
    except (OSError, ValueError, OverflowError, sqlite3.Error, zipfile.BadZipFile) as error:
        cli.error(str(error))


if __name__ == "__main__":
    main()
