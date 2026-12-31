"""Build original scenarios for the reader and room checks.

The default fixtures need only the kit. The optional live test reads
editor settings from a verified local map, with no art, voice or scripts.
"""
import ctypes as c
import json
import os
from pathlib import Path
import struct
import sys
import zipfile

root = Path(__file__).resolve().parents[1]
base = root / "local"
relay = sys.argv[2:] == ["--live-relay"]
cards = sys.argv[2:] == ["--live-cards"]
controls = cards or relay or sys.argv[2:] == ["--live-controls"]
solo_story = sys.argv[2:] == ["--solo-story"]
live_solo = solo_story or sys.argv[2:] == ["--live-solo"]
hub_pair = sys.argv[2:] == ["--live-hub"]
live_pair = hub_pair or controls or live_solo or sys.argv[2:] in (["--live"], ["--live-left"])
if live_pair:
    # Every playable fixture needs the verified editor settings below.
    # Use the same pinned reader as scenario() without assuming a release
    # kit is installed when testing a preview or a separate Script Kit.
    sys.path.insert(0, str(root / "windows"))
    from scenario import DLL, sections, scenario
    library = DLL
else:
    config = "release-package.json" if os.environ.get("COOP_QA_RELEASE") == "1" else "custom.json"
    kit = Path(json.loads((base / config).read_text("utf8"))["kit"])
    library = kit / "bin/StormLib.dll"
storm = c.WinDLL(str(library), use_last_error=True)
H, U = c.c_void_p, c.c_uint32
for name, args in {
    "SFileCreateArchive": [c.c_wchar_p, U, U, c.POINTER(H)],
    "SFileCreateFile": [H, c.c_char_p, c.c_uint64, U, U, U, c.POINTER(H)],
    "SFileWriteFile": [H, c.c_char_p, U, U],
    "SFileFinishFile": [H],
    "SFileOpenArchive": [c.c_wchar_p, U, U, c.POINTER(H)],
    "SFileOpenFileEx": [H, c.c_char_p, U, c.POINTER(H)],
    "SFileReadFile": [H, c.c_void_p, U, c.POINTER(U), c.c_void_p],
    "SFileCloseFile": [H],
    "SFileCloseArchive": [H],
}.items():
    fn = getattr(storm, name)
    fn.argtypes, fn.restype = args, c.c_bool


def ok(result):
    if not result:
        raise c.WinError(c.get_last_error())


asset = b"Original embedded asset for the authoring test"


def check_asset(path):
    archive, member, count = H(), H(), U()
    data = c.create_string_buffer(len(asset))
    ok(storm.SFileOpenArchive(str(path), 0, 0x100, c.byref(archive)))
    try:
        ok(storm.SFileOpenFileEx(archive, b"extra.txt", 0, c.byref(member)))
        try:
            ok(storm.SFileReadFile(member, data, len(asset), c.byref(count), None))
            if count.value != len(asset) or data.raw != asset:
                raise ValueError("An embedded file changed")
        finally:
            ok(storm.SFileCloseFile(member))
    finally:
        ok(storm.SFileCloseArchive(archive))


def chunk(key, data):
    return struct.pack("<4sI", key.encode(), len(data)) + data


def trigger(kind, text=0, when=18, owner=18):
    if controls and kind in (1, 2):
        # Allow both operators to click before the test checkpoint.
        when += 180
    record = bytearray(2400)
    struct.pack_into("<IIIHBBBBH", record, 0, 0, 0, when, 0, 0, 12, 0, 0, 0)
    struct.pack_into("<I", record, 324, text)
    record[346] = kind
    record[2372 + owner] = 1
    return record


def make(path, slots=(0, 1), forces=(0, 0), alliance=10, title="Relay", branch=False, loss=True,
         no_triggers=False, random_race=False, missing_start=False, split=False, relative=False, lose_first=False,
         opponent=False, settings=False):
    owner, force, race = bytearray(12), bytearray(20), bytearray(12)
    units = bytearray()
    for i, p in enumerate(slots):
        owner[p] = 6
        force[p] = forces[i]
        race[p] = 5 if random_race else i + 1
        for unit in (214, (0, 65)[i]):
            if missing_start and i == len(slots) - 1 and unit == 214:
                continue
            u = bytearray(36)
            struct.pack_into("<IHHH", u, 0, 1 + len(units) // 36, 256 + 512 * i, 448, unit)
            u[16] = p
            units += u
    if cards:
        center = bytearray(36)
        struct.pack_into("<IHHH", center, 0, 1 + len(units) // 36, 448, 272, 106)
        center[16] = slots[0]
        units += center
    if relay:
        guard = bytearray(36)
        struct.pack_into("<IHHH", guard, 0, 1 + len(units) // 36, 352, 448, 37)
        guard[16] = 5
        units += guard
    if split:
        extra = units[-36:]
        struct.pack_into("<IHH", extra, 0, 3, 480, 448)
        units += extra
    if live_pair or opponent:
        # StarCraft records a draw when every active slot wins. Give the
        # two allied humans an opposing computer on a separate force.
        owner[5], force[5], race[5] = 5, 1, 0
        for unit in (214, 37):
            u = bytearray(36)
            struct.pack_into("<IHHH", u, 0, 1 + len(units) // 36, 1616, 1632, unit)
            u[16] = 5
            units += u
    force[16] = alliance
    strings = [title, "Reach the relay.", "Team", "Signal sent.", "left.scx", "right.scx"]
    header = struct.pack("<H", len(strings))
    body = b""
    for s in strings:
        header += struct.pack("<H", 2 + len(strings) * 2 + len(body))
        body += s.encode() + b"\0"
    triggers = trigger(12, 2, 1)
    if branch:
        right = branch == "right"
        triggers += trigger(41, 5, 30 if right else 9) + trigger(41, 6, 9 if right else 30)
    victory = trigger(1, when=45 if lose_first else 18, owner=0 if split else 18)
    if relative:
        # Current Player commands a unit. Adding an owner changes the meaning.
        victory[15] = 2
        victory[4] = 13
    triggers += victory
    if loss:
        triggers += trigger(2, when=18 if lose_first else 45, owner=0 if split else 18)
    locations = bytearray(255 * 20)
    if relay:
        struct.pack_into("<IIIIHH", locations, 0, 192, 352, 448, 544, 1, 0)
        # The map arms switch 256. A script setting switch 1 must be
        # visible to a normal Switch condition before the map replies.
        arm, reply = trigger(13, owner=0), trigger(13, owner=0)
        arm[15], arm[340], arm[347] = 22, 255, 4
        reply[15], reply[14], reply[340], reply[347] = 11, 2, 1, 4
        triggers += arm + reply
    fields = [
        ("VER ", struct.pack("<H", 205 if path.suffix == ".scx" else 59)),
        ("TYPE", b"RAWB" if path.suffix == ".scx" else b"RAWS"),
        ("IOWN", owner), ("OWNR", owner), ("SIDE", race), ("ERA ", bytes(2)),
        ("DIM ", struct.pack("<HH", 64, 64)), ("MTXM", b"\x20\0" * 4096),
        ("UNIT", units), ("THG2", b""), ("MASK", b"\xff" * 4096),
        ("STR ", header + body), ("SPRP", struct.pack("<HH", 1, 2)),
        ("FORC", force), ("MRGN", locations), ("TRIG", b"" if no_triggers else triggers),
    ]
    if settings:
        table = bytearray(b"\1" * 228 + bytes(4168 - 228))
        if settings in ("regular", "easy"):
            table[0] = 0
            table[1596] = 2 if settings == "regular" else 4
            for pos, value in [(228, 40 * 256), (1824, 360), (2280, 50)]:
                struct.pack_into("<H", table, pos, value)
        fields.append(("UNIx", table))
    if live_pair:
        # The map reader accepts a small diagnostic CHK. StarCraft also
        # needs editor settings for a playable map. Use the local editor
        # sections only, keeping our terrain, placements and scripts.
        original = dict(sections(scenario("BP02")))
        data = dict(fields)
        for key in ("IVE2", "VCOD", "PUNI", "PUPx", "PTEx", "UNIx", "UPGx", "TECx"):
            data[key] = original[key.encode()]
        data.update({"SWNM": bytes(1024), "UPRP": bytes(1280), "UPUS": bytes(64),
                     "WAV ": bytes(2048), "MBRF": b"", "COLR": bytes(range(8))})
        fields = [(key.decode(), data[key.decode()]) for key in original if key.decode() in data]
    data = b"".join(chunk(key, value) for key, value in fields)
    archive, member = H(), H()
    if path.exists():
        raise ValueError("Choose a fresh fixture folder")
    ok(storm.SFileCreateArchive(str(path), 0, 8, c.byref(archive)))
    try:
        ok(storm.SFileCreateFile(archive, b"staredit\\scenario.chk", 0, len(data), 0, 0, c.byref(member)))
        ok(storm.SFileWriteFile(member, data, len(data), 0))
        ok(storm.SFileFinishFile(member))
        if split:
            ok(storm.SFileCreateFile(archive, b"extra.txt", 0, len(asset), 0, 0, c.byref(member)))
            ok(storm.SFileWriteFile(member, asset, len(asset), 0))
            ok(storm.SFileFinishFile(member))
    finally:
        ok(storm.SFileCloseArchive(archive))


def malformed_archives(directory):
    # All have a valid base mod. Reject even a single unsafe extra entry.
    spec = {"format": 1, "title": "Rejected", "id": "unsafe", "version": "1.0.0",
            "mode": "coop", "players": 2, "gameBuild": 13515, "entry": "Signal.scx", "assets": True}
    for case, filename in {"traversal": "assets/../escape.png", "absolute": "C:/escape.scx",
                           "backslash": "assets\\escape.png", "alias": "assets/UNIT.PNG",
                           "device": "assets/con.wav", "alternate": "assets/x:other.wav",
                           "trailing": "assets/space./a.wav", "script": "assets/script.js",
                           "extra": "hidden.scx", "link": "assets/link.png",
                           "reparse": "assets/reparse.png"}.items():
        with zipfile.ZipFile(directory / (case + ".zip"), "x") as archive:
            archive.writestr("mod.json", json.dumps(spec))
            archive.write(directory / "Signal.scx", "Signal.scx")
            archive.writestr("assets/unit.png", b"sample")
            extra = zipfile.ZipInfo(filename)
            # ZipInfo normally rewrites Windows separators on creation.
            extra.filename = filename
            if case == "link":
                extra.create_system = 3
                extra.external_attr = 0o120777 << 16
            elif case == "reparse":
                extra.external_attr = 0x400
            archive.writestr(extra, b"other")


if __name__ == "__main__":
    directory = Path(sys.argv[1]).resolve()
    live = (live_pair and directory.name == "campaign"
            and directory.parent.name.startswith("desktop-") and directory.parent.parent == base)
    if not live and (directory.parent != base or not directory.name.startswith("exercise-")):
        raise ValueError("Expected a new local exercise directory")
    if len(sys.argv) == 3 and sys.argv[2] == "--check-asset":
        check_asset(directory / "Co-op.scm")
        sys.exit(0)
    directory.mkdir()
    if solo_story:
        # The two difficulties run different records with the same destinations.
        make(directory / "hub.scx", slots=(2,), alliance=0, branch="left", title="Hub")
        make(directory / "easy.scx", slots=(2,), alliance=0, branch="right", title="Hub Easy")
        make(directory / "left.scx", slots=(0,), alliance=0, title="West")
        make(directory / "failed.scx", slots=(0,), alliance=0, title="West Easy", lose_first=True)
        make(directory / "right.scx", slots=(1,), alliance=0, title="East")
        (directory / "mod.json").write_text(json.dumps({
            "format": 1, "id": "relay-solo", "version": "1.0.0", "title": "Solo story",
            "gameBuild": 13515, "mode": "solo", "players": 1, "entry": "campaign.json"}))
        (directory / "campaign.json").write_text(json.dumps({
            "format": 1, "save": {"schema": 1}, "missions": [
                {"file": "hub.scx", "easy": "easy.scx", "next": "branch",
                 "hub": {"requires": ["left.scx", "right.scx"], "then": "end"}},
                {"file": "left.scx", "easy": "failed.scx", "next": "hub.scx"},
                {"file": "right.scx", "next": "hub.scx"}]}))
        sys.exit(0)
    if live_solo:
        make(directory / "victory.scx", title="Relay solo", slots=(2,), alliance=0)
        make(directory / "defeat.scx", title="Relay retreat", slots=(2,), alliance=0, lose_first=True)
        sys.exit(0)
    if live_pair:
        # The regular loss can be retried on Easy. The second exercise
        # starts on Easy and reaches the other branch before a restart.
        make(directory / "fork.scx", branch="right", lose_first=not hub_pair)
        make(directory / "retry.scx", branch="left" if hub_pair or sys.argv[2] == "--live-left" else "right")
        make(directory / "left.scx", title="Left")
        make(directory / "right.scx", title="Right", slots=(2, 7))
        if hub_pair:
            (directory / "campaign.json").write_text(json.dumps({
                "format": 1, "title": "Relay hub", "missions": [
                    {"file": "fork.scx", "easy": "retry.scx", "next": "branch",
                     "hub": {"requires": ["left.scx", "right.scx"], "then": "end"}},
                    {"file": "left.scx", "next": "fork.scx", "rules": {"resourceBonus": {"minerals": 91}}},
                    {"file": "right.scx", "next": "fork.scx"}]}), encoding="utf8")
            sys.exit(0)
        make(directory / "solo.scx", title="Relay solo", slots=(2,), alliance=0)
        (directory / "campaign.json").write_text(json.dumps({
            "format": 1, "title": "Live signal", "missions": [
                {"file": "fork.scx", "easy": "retry.scx", "next": "branch"},
                {"file": "left.scx", "next": "end"}, {"file": "right.scx"}]}), encoding="utf8")
        sys.exit(0)
    make(directory / "Signal.scx", settings="regular")
    make(directory / "Training.scx", title="Training", settings="easy")
    make(directory / "Home.scm", slots=(2, 7), title="Home")
    make(directory / "Different.scx", forces=(0, 1))
    make(directory / "Solo.scx", slots=(0,))
    make(directory / "Pilot.scx", slots=(2,), alliance=0, opponent=True, settings=True)
    make(directory / "Pilot easy.scx", slots=(2,), alliance=0, opponent=True, title="Pilot Easy")
    make(directory / "Solo return.scx", slots=(0,), alliance=0, title="Solo return")
    make(directory / "Solo random.scx", slots=(2,), random_race=True)
    make(directory / "Solo missing.scx", slots=(2,), missing_start=True)
    make(directory / "Split.scm", slots=(0,), split=True)
    make(directory / "Relative.scm", slots=(0,), split=True, relative=True)
    make(directory / "Random.scx", alliance=15)
    make(directory / "Allied victory.scx", alliance=14)
    make(directory / "Separate vision.scx", alliance=2)
    make(directory / "Terrain.scm", no_triggers=True)
    make(directory / "Layout.scm", alliance=1, no_triggers=True, random_race=True, missing_start=True)
    make(directory / "Partial.scx", loss=False)
    make(directory / "Fork.scx", branch=True)
    make(directory / "left.scx", title="Left")
    make(directory / "right.scx", title="Right")
    malformed_archives(directory)
    (directory / "campaign.json").write_text(json.dumps({
        "format": 1, "title": "Last Signal", "missions": [
            {"file": "Signal.scx", "easy": "Training.scx", "title": "Send the signal"},
            {"file": "Home.scm", "title": "Find a way home"}]}), encoding="utf8")
