"""Generate Crosswind Basin from scratch using the checked local editor header."""
import ctypes as c
import json
from pathlib import Path
import struct
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "windows"))
from scenario import CHK, H, U, check, lib, scenario, sections


TITLE = "Crosswind Basin"
OBJECTIVE = ("Destroy the northern Barracks. Keep at least one completed Command Center. "
             "Use Field aid near an SCV to heal your infantry.")


def layout(humans, easy, crossing=False):
    units = bytearray()

    def add(slot, kind, x, y, resources=0):
        row = bytearray(36)
        struct.pack_into("<IHHH", row, 0, len(units) // 36 + 1, int(x * 32), int(y * 32), kind)
        row[14] = 17 if resources else 1
        row[16] = slot - 1
        struct.pack_into("<I", row, 20, resources)
        units.extend(row)

    for slot, x in enumerate((14, 50)[:humans], 1):
        side = 1 if slot == 1 else -1
        add(slot, 214, x, 48.5)
        add(slot, 106, x, 48.5)
        add(slot, 111, x + side * 7, 45.5)
        add(slot, 109, x + side * 6.5, 51)
        if crossing:
            add(slot, 112, x + side * 5.5, 56)
        for dx in range(4):
            add(slot, 7, x + dx - 1.5, 51)
        for dx in range(4 if easy else 3):
            add(slot, 0, x + dx, 45)
        for dy in range(6):
            add(12, 176 + dy % 3, x - side * 7, 46.5 + dy, 1500)
        add(12, 188, x, 55, 5000)

    add(6, 214, 32, 8.5)
    for x in ((14, 50) if crossing else (32,)):
        add(6, 111, x, 8.5)
        for i in range(4 + humans + (0 if easy else 2)):
            add(6, 0, x - 4 + i, 12)
    for side in (-1, 1):
        for dy in range(5):
            add(12, 176, 32 + side * 26, 28.5 + dy, 1200)

    # Two paths around the basin with expansion sites at either edge.
    terrain = bytearray()
    for y in range(64):
        for x in range(64):
            lake = (x - 32) ** 2 + (y - 30) ** 2 < 64
            road = abs(abs(x - 32) * 2 - (40 - abs(y - 30))) < 3
            if crossing:
                road = (11 <= x <= 16 or 30 <= x <= 33 or 47 <= x <= 52)
                lake = 24 <= y <= 34 and 8 <= x <= 55 and not road
            tile = 96 if lake else 32 if road else 33 + (x * 7 + x * y + y * 11) % 3
            terrain += struct.pack("<H", tile)
    return terrain, units


def triggers(easy):
    def record():
        row = bytearray(2400)
        row[2372 + 18] = 1  # Human force.
        return row

    opening = record()
    opening[15] = 22  # Always, once per human.
    for i, amount in enumerate((250 if easy else 150, 50)):
        struct.pack_into("<IIHBBB", opening, 336 + 32 * i, 13, amount, i, 26, 8, 4)
    for i, switch in enumerate([250, 249] if easy else [250]):
        struct.pack_into("<IHBBB", opening, 404 + 32 * i, switch - 1, 0, 13, 4, 4)
    for switch, result in ((251, 1), (252, 2)):
        end = record()
        end[14:17] = bytes([2, 11, switch - 1])
        end[346] = result
        opening += end
    return opening


def make(folder, vcod, humans, easy, crossing=False):
    owner, race, force = bytearray(12), bytearray(12), bytearray(20)
    owner[:humans] = bytes([6]) * humans
    owner[5], force[5], force[16] = 5, 1, 10
    race[0], race[1], race[5] = 1, 1, 1
    terrain, units = layout(humans, easy, crossing)
    title = "The Causeway" if crossing else TITLE
    objective = OBJECTIVE.replace("the northern Barracks", "both northern Barracks") if crossing else OBJECTIVE
    name = ("Causeway" if crossing else "Basin") + (".easy" if humans == 2 and easy else "") + ".scx"
    locations = bytearray(255 * 20)
    struct.pack_into("<IIII", locations, 63 * 20, 0, 0, 2048, 2048)
    # Standard UMS tables. All research is available and begins unresearched.
    data = {
        b"TYPE": b"RAWB", b"VER ": struct.pack("<H", 205),
        b"IVE2": struct.pack("<H", 11), b"VCOD": vcod,
        b"IOWN": owner, b"OWNR": owner, b"ERA ": bytes(2),
        b"DIM ": struct.pack("<HH", 64, 64), b"SIDE": race,
        b"MTXM": terrain, b"PUNI": bytes([1]) * 5700,
        b"UNIT": units, b"THG2": b"", b"MASK": b"\xff" * 4096,
        b"STR ": struct.pack("<HHH", 2, 6, 7 + len(title)) + (title + "\0" + objective + "\0").encode(),
        b"UPRP": bytes(1280), b"UPUS": bytes(64), b"MRGN": locations,
        b"TRIG": triggers(easy), b"MBRF": b"", b"SPRP": struct.pack("<HH", 1, 2),
        b"FORC": force, b"WAV ": bytes(2048), b"SWNM": bytes(1024), b"COLR": bytes(range(8)),
        b"PUPx": bytes(24 * 61) + bytes([1]) * 61 + bytes(61) + bytes([1]) * (12 * 61),
        b"PTEx": bytes(24 * 44) + bytes([1]) * 44 + bytes(44) + bytes([1]) * (12 * 44),
        b"UNIx": bytes([1]) * 228 + bytes(3940), b"UPGx": bytes([1]) * 61 + bytes(733),
        b"TECx": bytes([1]) * 44 + bytes(352),
    }
    chk = b"".join(struct.pack("<4sI", key, len(value)) + value for key, value in data.items())
    archive, member = H(), H()
    lib.SFileCreateArchive.argtypes = [c.c_wchar_p, U, U, c.POINTER(H)]
    check(lib.SFileCreateArchive(str(folder / name), 0, 8, c.byref(archive)))
    try:
        check(lib.SFileCreateFile(archive, CHK, 0, len(chk), 0, 0, c.byref(member)))
        check(lib.SFileWriteFile(member, chk, len(chk), 0))
        check(lib.SFileFinishFile(member))
    finally:
        check(lib.SFileCloseArchive(archive))


def showcase(dest, header, mission):
    # This editable project exercises the regular kit, including per-map rules.
    from shutil import copyfile
    project = dest / "showcase"
    project.mkdir()
    for easy in (False, True):
        make(project, header, 2, easy)
        make(project, header, 2, easy, crossing=True)
    examples = Path(__file__).parent
    for script in ("rts.lua", "rts-kit.lua", "rts-production.lua"):
        copyfile(examples / script, dest / script)
    presets = ROOT / "custom" / "doctrines"
    infantry = json.loads((presets / "infantry-first.json").read_text())
    armor = json.loads((presets / "armor-first.json").read_text())
    mod = {"format": 1, "id": "crosswind-command", "version": "1.0.0", "gameBuild": 13515,
           "mode": "coop", "players": 2, "entry": "campaign.json", "title": "Crosswind Command",
           "assets": False, "hd": False,
           "rules": {"deposits": {"minerals": 1800, "gas": 6000}, "resourceBonus": {"gas": 25}}}
    first = dict(mission, rules=infantry, briefing="P1 leads infantry with Stim Packs. P2 commands armor "
                 "with Spider Mines. Take opposite shores and destroy the northern Barracks.")
    second = {"file": "Causeway.scx", "easy": "Causeway.easy.scx",
              "rules": dict(armor, resourceBonus={"minerals": 100, "gas": 50}),
              "objectives": "Destroy both northern Barracks. Keep at least one completed Command Center.",
              "briefing": "P1 takes armor. P2 takes infantry. Each base has an Academy. Select your Barracks "
                          "and use Order + rally to send a Vulture across the causeway. Clear both enemy camps."}
    config = json.loads((examples / "rts.json").read_text())
    config["requires"].append("selection")
    config["sources"].update(basin="rts.lua", production="rts-production.lua")
    for path, data in ((project / "mod.json", mod), (dest / "combined.json", config),
                       (project / "campaign.json", {"format": 1, "title": mod["title"], "missions": [first, second]})):
        path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf8")
    (dest / "combined.lua").write_text(
        'local battle, train = import("basin"), import("production")\n'
        'return function(frame, game, ui)\n'
        '    battle(frame, game, ui, train)\n'
        'end\n', encoding="utf8")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Provide a new output folder")
    dest = Path(sys.argv[1]).resolve()
    header = dict(sections(scenario("BP02")))[b"VCOD"]
    dest.mkdir(parents=True)
    for sub, count, level in (("coop", 2, False), ("solo", 1, False), ("solo-easy", 1, True)):
        folder = dest / sub
        folder.mkdir()
        make(folder, header, count, level)
    make(dest / "coop", header, 2, True)
    mission = {"file": "Basin.scx", "easy": "Basin.easy.scx", "objectives": OBJECTIVE,
               "briefing": "Take the east or west shore. Watch for attacks from the north. "
                           "Build an army and destroy the enemy Barracks."}
    (dest / "coop" / "campaign.json").write_text(json.dumps(
        {"format": 1, "title": TITLE, "missions": [mission]}, indent=2) + "\n", encoding="utf8")
    showcase(dest, header, mission)
