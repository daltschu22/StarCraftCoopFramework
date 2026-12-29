"""Build tiny, original scenario fixtures for the reader and room checks.
These deliberately have no art, sound or dependencies on another campaign.
"""
import ctypes as c
import json
from pathlib import Path
import struct
import sys

root = Path(__file__).resolve().parents[1]
base = root / "local"
kit = Path(json.loads((base / "custom.json").read_text("utf8"))["kit"])
storm = c.WinDLL(str(kit / "bin/StormLib.dll"), use_last_error=True)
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
    record = bytearray(2400)
    struct.pack_into("<IIIHBBBBH", record, 0, 0, 0, when, 0, 0, 12, 0, 0, 0)
    struct.pack_into("<I", record, 324, text)
    record[346] = kind
    record[2372 + owner] = 1
    return record


def make(path, slots=(0, 1), forces=(0, 0), alliance=10, title="Relay", branch=False, loss=True,
         no_triggers=False, random_race=False, missing_start=False, split=False, relative=False):
    owner, force, race = bytearray(12), bytearray(20), bytearray(12)
    units = bytearray()
    for i, p in enumerate(slots):
        owner[p] = 6
        force[p] = forces[i]
        race[p] = 5 if random_race else i + 1
        for unit in (214, (0, 65)[i]):
            if missing_start and i == 1 and unit == 214:
                continue
            u = bytearray(36)
            struct.pack_into("<IHHH", u, 0, 1 + len(units) // 36, 256 + 512 * i, 448, unit)
            u[16] = p
            units += u
    if split:
        extra = units[-36:]
        struct.pack_into("<IHH", extra, 0, 3, 480, 448)
        units += extra
    force[16] = alliance
    strings = [title, "Reach the relay.", "Team", "Signal sent.", "left.scx", "right.scx"]
    header = struct.pack("<H", len(strings))
    body = b""
    for s in strings:
        header += struct.pack("<H", 2 + len(strings) * 2 + len(body))
        body += s.encode() + b"\0"
    triggers = trigger(12, 2, 1)
    if branch:
        triggers += trigger(41, 5, 9) + trigger(41, 6, 30)
    victory = trigger(1, owner=0 if split else 18)
    if relative:
        # Current Player commands a unit. Adding an owner changes the meaning.
        victory[15] = 2
        victory[4] = 13
    triggers += victory
    if loss:
        triggers += trigger(2, when=45, owner=0 if split else 18)
    data = b"".join(chunk(key, value) for key, value in [
        ("VER ", struct.pack("<H", 205 if path.suffix == ".scx" else 59)),
        ("TYPE", b"RAWB" if path.suffix == ".scx" else b"RAWS"),
        ("IOWN", owner), ("OWNR", owner), ("SIDE", race), ("ERA ", bytes(2)),
        ("DIM ", struct.pack("<HH", 64, 64)), ("MTXM", b"\x20\0" * 4096),
        ("UNIT", units), ("THG2", b""), ("MASK", b"\xff" * 4096),
        ("STR ", header + body), ("SPRP", struct.pack("<HH", 1, 2)),
        ("FORC", force), ("MRGN", bytes(255 * 20)), ("TRIG", b"" if no_triggers else triggers),
    ])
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


if __name__ == "__main__":
    directory = Path(sys.argv[1]).resolve()
    if directory.parent != base or not directory.name.startswith("exercise-"):
        raise ValueError("Expected a new local exercise directory")
    if len(sys.argv) == 3 and sys.argv[2] == "--check-asset":
        check_asset(directory / "Co-op.scm")
        sys.exit(0)
    directory.mkdir()
    make(directory / "Signal.scx")
    make(directory / "Training.scx", title="Training")
    make(directory / "Home.scm", slots=(2, 7), title="Home")
    make(directory / "Different.scx", forces=(0, 1))
    make(directory / "Solo.scx", slots=(0,))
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
    (directory / "campaign.json").write_text(json.dumps({
        "format": 1, "title": "Last Signal", "missions": [
            {"file": "Signal.scx", "easy": "Training.scx", "title": "Send the signal"},
            {"file": "Home.scm", "title": "Find a way home"}]}), encoding="utf8")
