"""Build the original Dustline map in a new project folder on Windows.

Use the checkout's pinned StormLib and the verified editor validation table.
No reference terrain, placements, triggers, balance tables or art are used.
"""
import ctypes as c
import json
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "windows"))
from scenario import H, U, check, lib, scenario, sections


def trigger(result, switch):
    record = bytearray(2400)
    # Force 1 owns both endings. Switch numbers in the CHK are zero based.
    record[14:17] = bytes([2, 11, switch - 1])
    record[346] = result
    record[2372 + 18] = 1
    return record


def layout():
    units = bytearray()

    def place(owner, kind, x, y):
        row = bytearray(36)
        struct.pack_into("<IHHH", row, 0, 1 + len(units) // 36, x, y, kind)
        row[16] = owner - 1
        units.extend(row)

    for slot, x in [(1, 960), (2, 1088)]:
        place(slot, 214, x, 1024)
        place(slot, 2, x, 1024)
        for dx in (-32, 0, 32):
            place(slot, 0, x + dx, 1088)
    place(6, 214, 1024, 1872)
    for x, y in [(1024, 1024), (256, 1024), (1024, 272), (1632, 704),
                 (1776, 1344), (1024, 1744)]:
        place(12, 196, x, y)
    for x, y in [(184, 960), (1088, 192), (960, 192), (1712, 624),
                 (1856, 1424), (816, 1744), (1232, 1744), (960, 1856), (1088, 1856)]:
        place(6, 37, x, y)
    # Walkable dirt with tracks through the central pad and the east loop.
    terrain = bytearray()
    for y in range(64):
        for x in range(64):
            road = (abs(x-32) < 2 or abs(y-32) < 2 or
                    (x > 32 and abs(2*(y-32) - (x-32)) < 3) or
                    (x > 32 and abs(2*(y-32) + (x-32)) < 3))
            pad = (x-32)**2 + (y-32)**2 < 36
            variant = (x*43 + y*37 + x*y*11) % 5
            terrain += struct.pack("<H", 32 + (0 if road or pad else 1 + variant))
    return terrain, units


def make(path):
    editor = dict(sections(scenario("BP02")))
    owner, race, force = bytearray(12), bytearray(12), bytearray(20)
    owner[0], owner[1], owner[5] = 6, 6, 5
    race[0], race[1] = 1, 1
    force[5], force[16] = 1, 10
    title = "Dustline Outpost"
    objective = ("Complete two jobs each. Return your couriers to the outpost to turn in cargo. "
                 "Hold the south gate together for four seconds. Keep at least one courier alive.")
    text = title.encode() + b"\0" + objective.encode() + b"\0"
    terrain, units = layout()
    data = {
        b"VER ": struct.pack("<H", 205), b"TYPE": b"RAWB",
        b"IVE2": struct.pack("<H", 11), b"VCOD": editor[b"VCOD"],
        b"IOWN": owner, b"OWNR": owner, b"SIDE": race, b"ERA ": bytes(2),
        b"DIM ": struct.pack("<HH", 64, 64), b"MTXM": terrain, b"UNIT": units,
        b"THG2": b"", b"MASK": b"\xff" * 4096,
        b"STR ": struct.pack("<HHH", 2, 6, 7 + len(title)) + text,
        b"SPRP": struct.pack("<HH", 1, 2), b"FORC": force, b"MRGN": bytes(255 * 20),
        b"TRIG": trigger(1, 1) + trigger(2, 2), b"MBRF": b"", b"COLR": bytes(range(8)),
        b"SWNM": bytes(1024), b"UPRP": bytes(1280), b"UPUS": bytes(64), b"WAV ": bytes(2048),
        b"PUNI": bytes([1])*5700, b"PUPx": bytes(2318), b"PTEx": bytes(1672),
        b"UNIx": bytes([1])*228 + bytes(3940), b"UPGx": bytes([1])*61 + bytes(733),
        b"TECx": bytes([1])*44 + bytes(352),
    }
    chk = b"".join(struct.pack("<4sI", k, len(data[k])) + data[k] for k in editor if k in data)
    path.mkdir(parents=True)
    name = "Dustline.scx"
    archive, member = H(), H()
    lib.SFileCreateArchive.argtypes = [c.c_wchar_p, U, U, c.POINTER(H)]
    check(lib.SFileCreateArchive(str(path / name), 0, 8, c.byref(archive)))
    try:
        check(lib.SFileCreateFile(archive, b"staredit\\scenario.chk", 0, len(chk), 0, 0, c.byref(member)))
        check(lib.SFileWriteFile(member, chk, len(chk), 0))
        check(lib.SFileFinishFile(member))
    finally:
        check(lib.SFileCloseArchive(archive))
    mission = {"file": name, "title": title, "objectives": objective,
               "briefing": "Choose a job on your own board. Your squad deploys automatically. "
                           "Keep the gold-ringed courier alive. Return to heal and reinforce."}
    (path / "campaign.json").write_text(json.dumps(
        {"format": 1, "title": title, "missions": [mission]}, indent=2) + "\n", encoding="utf8")


if __name__ == "__main__":
    make(Path(sys.argv[1]).resolve())
