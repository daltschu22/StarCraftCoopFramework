"""Build a native Brood War solo or two-player melee map."""
import argparse
from hashlib import sha256
from pathlib import Path
import random
import struct
import subprocess

from scenario import read, sections

CONTROL = "bc76acf734481c1da0e921b382f26d29d198d09f5e6ed5b245fdac5a73eca688"
SIDE = 512
# One quadrant. Reflect the shoreline and resource sites across the center lines.
SITES = [(144, 144), (103, 144), (155, 91), (54, 48),
         (62, 214), (210, 191), (225, 46)]
LAKES = [(63, 103, 44, 17), (25, 124, 20, 30), (121, 48, 14, 28),
         (152, 32, 36, 13), (114, 203, 16, 29), (137, 221, 19, 11),
         (185, 130, 10, 24), (219, 102, 24, 12), (246, 119, 12, 19),
         (24, 244, 20, 30), (192, 247, 27, 12), (253, 254, 24, 24)]


def terrain():
    rng = random.Random(512)
    tiles = bytearray(rng.choice((32, 32, 32, 32, 33, 34, 35)) for _ in range(SIDE**2))
    for cx, cy, rx, ry in LAKES:
        for y in range(max(0, cy - ry), min(256, cy + ry + 1)):
            for x in range(max(0, cx - rx), min(256, cx + rx + 1)):
                if ((x - cx) * ry)**2 + ((y - cy) * rx)**2 <= (rx * ry)**2:
                    for i in (x, 511 - x):
                        for j in (y, 511 - y):
                            tiles[j * SIDE + i] = 96
    data = bytearray(2 * len(tiles))
    data[::2] = tiles
    return data


def scenario(source, race="T", opponents="PZT", ally=None, close=False):
    if sha256(source).hexdigest() != CONTROL:
        raise ValueError("Expected the --live-solo victory scenario")
    humans = race + (ally or "")
    count = len(humans) + len(opponents)
    if close and count != 2:
        raise ValueError("Close starts require a duel")
    if (len(race) != 1 or ally is not None and len(ally) != 1 or not opponents
            or count > 8 or set(humans + opponents) - set("ZTP")):
        raise ValueError("Choose 1-2 humans and at least one computer, up to 8 players, using Z, T or P")
    fields = dict(sections(source))
    fields[b"DIM "] = struct.pack("<HH", SIDE, SIDE)
    fields[b"MTXM"] = terrain()
    fields[b"MASK"] = b"\xff" * SIDE**2
    fields[b"OWNR"] = fields[b"IOWN"] = bytes([6] * len(humans) + [5] * len(opponents)).ljust(12, b"\0")
    fields[b"SIDE"] = bytes("ZTP".index(r) for r in humans + opponents).ljust(12, b"\0")
    if ally:
        fields[b"FORC"] = bytes(2) + bytes([1] * len(opponents)) + bytes(14 - len(opponents)) + bytes([14, 14, 0, 0])
    else:
        fields[b"FORC"] = bytes([0, 1, 2, 3]) + bytes(16)
    fields[b"TRIG"] = b""
    locations = bytearray(255 * 20)
    struct.pack_into("<IIII", locations, 63 * 20, 0, 0, SIDE * 32, SIDE * 32)
    fields[b"MRGN"] = locations
    fields[b"SCMF"] = b"coop-melee-v1" if ally else b"solo-melee-v1"
    title = b"South Crossing 512\0" if close else b"Four Rivers 512\0"
    faction = " and ".join({"Z": "Zerg", "T": "Terran", "P": "Protoss"}[r] for r in humans)
    cpu = ("one computer", "two computers", "three computers", "four computers",
           "five computers", "six computers", "seven computers")[len(opponents) - 1]
    desc = f"Native melee. {faction} against {cpu}. Destroy all enemy buildings.\0".encode()
    fields[b"STR "] = struct.pack("<HHH", 2, 6, 6 + len(title)) + title + desc
    units = bytearray()

    used = set()

    def add(owner, kind, x, y, amount=0):
        # Include the full landing zone at every expansion, even though
        # the engine only places a starting building at the four mains.
        w, h = {214: (4, 3), 188: (4, 2)}.get(kind, (2, 1))
        left, top = int(x - w / 2), int(y - h / 2)
        for a in range(left, left + w):
            for b in range(top, top + h):
                if not (0 <= a < SIDE and 0 <= b < SIDE) or (a, b) in used:
                    raise ValueError(f"Invalid footprint at {a}, {b}")
                if fields[b"MTXM"][2 * (a + SIDE * b)] == 96:
                    raise ValueError(f"Water under footprint at {a}, {b}")
                used.add((a, b))
        if owner is None:
            return
        unit = bytearray(36)
        struct.pack_into("<IHHH", unit, 0, len(units) // 36 + 1, int(32 * x), int(32 * y), kind)
        unit[14] = 0x11 if amount else 1
        unit[16] = owner
        struct.pack_into("<I", unit, 20, amount)
        units.extend(unit)

    # Use diagonally opposite starts for a duel. Fill the outer ring only
    # after all four inner positions have been assigned.
    starts = [(0, 0), (2, 0)] if count == 2 else [
        (i, site) for site in (0, 3) for i in range(4)
    ][:count]
    if close:
        starts = [(3, 5), (2, 5)]
    owners = {start: i for i, start in enumerate(starts)}
    for quadrant, (sx, sy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
        for ix, (cx, cy) in enumerate(SITES):
            x = 256 + (cx - 256) * sx
            y = 256 + (cy + 0.5 - 256) * sy
            add(owners.get((quadrant, ix)), 214, x, y)
            for n, dx in enumerate((6, 7, 7, 8, 8, 7, 7, 6)):
                add(11, 176 + n % 3, x - dx, y + n - 4, 1500)
            add(11, 188, x, y - 6.5, 5000)
    fields[b"UNIT"] = units
    return b"".join(struct.pack("<4sI", k, len(v)) + v for k, v in fields.items())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("control", type=Path)
    parser.add_argument("kit", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--race", choices=list("ZTP"), default="T")
    parser.add_argument("--ally", choices=list("ZTP"), help="Second human race for Top vs Bottom")
    parser.add_argument("--close", action="store_true", help="Duel across column 256 on row 320")
    parser.add_argument("--opponents", default="PZT", help="One race per computer, e.g. PZTPZTP")
    args = parser.parse_args()
    target = args.out.resolve()
    if target.exists() or target.suffix.lower() != ".scx":
        parser.error("Choose a fresh .scx path")
    raw = scenario(read(args.control.resolve()), args.race, args.opponents, args.ally, args.close)
    subprocess.run([args.kit / "bin/coop-inspect.exe", "--variant", args.control.resolve(), target],
                   input=raw, check=True)
    if read(target) != raw:
        raise ValueError("Map did not round-trip")
    print(sha256(target.read_bytes()).hexdigest(), target)
