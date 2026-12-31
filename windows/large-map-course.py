"""Create disposable movement, minimap and pathing tests from the solo control."""
import argparse
from hashlib import sha256
from pathlib import Path
import random
import struct
import subprocess
import tempfile

from fixture import action
from journey import bring, condition, switch
from scenario import LOCAL, read, sections

# Pin the CHK, independent of archive timing. Never edit a user's map.
CONTROL = "bc76acf734481c1da0e921b382f26d29d198d09f5e6ed5b245fdac5a73eca688"


def record(owners, tests, commands):
    result = bytearray(2400)
    result[:20 * len(tests)] = b"".join(tests)
    result[320:320 + 32 * len(commands)] = b"".join(commands)
    for owner in owners:
        result[2372 + owner] = 1
    return result


def result(kind):
    return struct.pack("<IIIIIIHBBBBH", 0, 0, 0, 0, 0, 0, 0, kind, 0, 4, 0, 0)


def lakes(spacing, radius):
    """Keep both start/target zones clear, with a wall across each direct route."""
    tiles = bytearray(b"\x20\0" * (512 * 512))
    for y in range(512):
        for x in range(512):
            dx = x % spacing - spacing // 2
            dy = y % spacing - spacing // 2
            if dx * dx + dy * dy > radius * radius:
                continue
            if (x - 50)**2 + (y - 51)**2 < 49:
                continue
            if min((x - 253)**2 + (y - 320)**2, (y - 253)**2 + (x - 320)**2) < 324:
                continue
            struct.pack_into("<H", tiles, 2 * (512 * y + x), 96)
    for y in range(317, 324):
        for x in range(252, 255):
            for a, b in ((x, y), (y, x)):
                struct.pack_into("<H", tiles, 2 * (512 * b + a), 96)
    return tiles


def overview(fields, tour):
    """A visible asymmetrical shoreline, an unexplored corner and six camera targets."""
    rng = random.Random(512)
    terrain = bytearray()
    for y in range(512):
        for x in range(512):
            tile = rng.choice((32, 32, 32, 32, 33, 34, 35))
            if x == 256 or y == 256:
                tile = 34
            if ((243 <= x <= 248 and 247 <= y <= 250)
                    or (x - 94)**2 + (y - 112)**2 < 60**2
                    or (300 <= x < 460 and 90 <= y < 138)
                    or (406 <= x < 460 and 138 <= y < 245)
                    or (370 <= x < 388 and 300 <= y < 412)
                    or (270 <= x < 388 and 394 <= y < 412)):
                tile = 96
            terrain += struct.pack("<H", tile)
    fields[b"MTXM"] = terrain
    fields[b"MASK"] = bytes(0xff if x <= 200 and y >= 400 else 0xfb
                            for y in range(512) for x in range(512))
    units = bytearray()

    def spawn(player, kind, x, y):
        unit = bytearray(36)
        struct.pack_into("<IHHH", unit, 0, 1 + len(units) // 36, round(32 * x), round(32 * y), kind)
        unit[16] = player
        units.extend(unit)

    spawn(2, 214, 255, 255)
    spawn(2, 106, 251, 253.5)
    for x in (249.5, 253.5):
        spawn(2, 109, x, 258)
    for x, y in ((255, 251), (254, 253), (255, 254), (254, 255)):
        spawn(2, 7, x, y)
    for y in range(253, 256):
        for x in (257, 258):
            spawn(2, 0, x, y)
    for x, y in ((16, 16), (496, 16), (16, 496), (496, 496), (320, 320)):
        spawn(2, 0, x, y)
    spawn(5, 214, 48, 48)
    spawn(5, 37, 48, 48)
    fields[b"UNIT"] = units
    locations = fields[b"MRGN"]
    struct.pack_into("<IIII", locations, 63 * 20, 0, 0, 16384, 16384)
    triggers = [
        record([2], [condition(22)], [action(26, player=2, amount=5000, op=7, unit=u) for u in (0, 1)]),
        record([2], [condition(2, player=5, unit=37, op=1)], [result(1)]),
        record([2], [condition(2, player=2, unit=229, op=1)], [result(2)]),
    ]
    if tour:
        targets = [(496, 496), (16, 16), (496, 16), (16, 496), (320, 320), (255, 255)]
        for i, (x, y) in enumerate(targets):
            x, y = 32 * x, 32 * y
            struct.pack_into("<IIII", locations, i * 20, x - 2, y - 2, x + 2, y + 2)
            # Center View only. No units move during the tour.
            center = struct.pack("<IIIIIIHBBBBH", i + 1, 0, 0, 0, 0, 0, 0, 10, 0, 4, 0, 0)
            triggers.append(record([2], [condition(12, amount=4 + 6 * i)], [center]))
    fields[b"TRIG"] = b"".join(triggers)
    strings = [b"Explore 512", b"Explore freely. Defeat the Zergling at (48, 48) to finish.",
               b"Command", b"Explore", b"left.scx", b"right.scx"]
    body = bytearray()
    header = struct.pack("<H", len(strings))
    for text in strings:
        header += struct.pack("<H", 2 + 2 * len(strings) + len(body))
        body += text + b"\0"
    fields[b"STR "] = header + body


def course(control, mode):
    if sha256(control).hexdigest() != CONTROL:
        raise ValueError("Expected the verified --live-solo victory scenario")
    fields = {key: bytearray(data) for key, data in sections(control)}
    side = 64 if mode == "classic" else 512
    fields[b"DIM "] = struct.pack("<HH", side, side)
    if mode in ("explore", "tour"):
        overview(fields, mode == "tour")
    else:
        movement(fields, mode, side)
    return b"".join(struct.pack("<4sI", k, len(v)) + v for k, v in fields.items())


def army(units, player, x, y):
    """Expand the single test Marine into a supplied 200-unit formation."""
    def place(kind, px, py):
        unit = bytearray(36)
        struct.pack_into("<IHHH", unit, 0, 1 + len(units) // 36, px, py, kind)
        unit[14], unit[16] = 1, player
        units.extend(unit)

    for row in range(-5, 5):
        for col in range(-10, 10):
            if col or row:
                place(0, x + col * 32, y + row * 32)
    for i in range(25):
        place(109, x + (i % 5 * 4 - 8) * 32, y + (35 + i // 5 * 3) * 32 - 16)


def movement(fields, mode, side):
    fields[b"MASK"] = b"\xff" * (side * side)
    if mode == "lakes":
        fields[b"MTXM"] = lakes(16, 2)
    elif mode == "ponds":
        fields[b"MTXM"] = lakes(8, 1)
    elif mode in ("islands", "gauntlet"):
        fields[b"MTXM"] = lakes(6, 1)
        if mode == "gauntlet":
            # Leave the route through the obstacle field fully populated.
            for y in range(220, 360):
                for x in range(220, 360):
                    water = (x % 6 - 3)**2 + (y % 6 - 3)**2 <= 1
                    struct.pack_into("<H", fields[b"MTXM"], 2 * (512 * y + x), 96 if water else 32)
    elif mode == "overflow":
        # Thousands of isolated WALKABLE islands cannot safely be coalesced.
        tiles = lakes(6, 1)
        for y in range(512):
            for x in range(512):
                if min((x - 50)**2 + (y - 51)**2, (x - 253)**2 + (y - 320)**2) > 400:
                    i = 2 * (512 * y + x)
                    tiles[i] = 96 if tiles[i] == 32 else 32
        fields[b"MTXM"] = tiles
    else:
        fields[b"MTXM"] = b"\x20\0" * (side * side)
    owners = [2, 7] if mode in ("pair", "corner", "classic", "lakes", "gauntlet", "armies") else [2]
    units = fields[b"UNIT"]
    if len(owners) == 2:
        # Keep the string length so the other offsets remain unchanged.
        fields[b"STR "] = fields[b"STR "].replace(b"Relay solo", b"Relay pair")
        for key in (b"IOWN", b"OWNR"):
            fields[key][7] = 6
        fields[b"SIDE"][7] = fields[b"SIDE"][2]
        fields[b"FORC"][16] = 10
        for i in range(0, len(units), 36):
            if units[i + 16] == 2:
                copy = units[i:i+36]
                struct.pack_into("<I", copy, 0, 1 + len(units) // 36)
                copy[16] = 7
                units += copy

    # Use 4-pixel boxes for a single Marine. Entire formations must fit
    # inside disjoint squares on opposite sides of the old map boundary.
    count, radius = (200, 18 * 32) if mode == "armies" else (1, 2)
    timeout = {"armies": 120, "gauntlet": 55}.get(mode, 24)
    locations = fields[b"MRGN"]
    struct.pack_into("<IIII", locations, 63 * 20, 0, 0, side * 32, side * 32)
    outward, home, far_tests, near_tests = [], [], [], []
    for j, player in enumerate(owners):
        vertical = mode == "vertical" or player == 7
        start = 1 + j * 2
        origin, lane = {"classic": (12, 40), "corner": (486, 507)}.get(mode, (244, 320))
        if mode == "gauntlet":
            origin, lane = 240, 321
        if mode == "armies":
            origin, lane = 224, 384
        distance = {"armies": 64, "gauntlet": 36}.get(mode, 18)
        for k, tile in enumerate((origin, origin + distance)):
            along, fixed = tile * 32 + 16, lane * 32 + 16
            x, y = (fixed, along) if vertical else (along, fixed)
            struct.pack_into("<IIII", locations, (start + k - 1) * 20,
                             x-radius, y-radius, x+radius, y+radius)
            if k == 0:
                for i in range(0, len(units), 36):
                    if units[i + 16] == player:
                        struct.pack_into("<HH", units, i + 4, x, y)
                if mode == "armies":
                    army(units, player, x, y)
        outward.append(action(46, player=player, location=64, amount=start + 1))
        home.append(action(46, player=player, location=64, amount=start))
        far_tests.append(bring(player, 0, start + 1, count))
        near_tests.append(bring(player, 0, start, count))
    fields[b"TRIG"] = b"".join([
        record([2], [condition(12, amount=2)], outward),
        record([2], far_tests, [action(13, amount=0, op=4), *home]),
        record(owners, [switch(0), *near_tests], [result(1)]),
        record(owners, [condition(12, amount=timeout)], [result(2)]),
    ])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("control", type=Path)
    parser.add_argument("kit", type=Path)
    args = parser.parse_args()
    source = read(args.control.resolve())
    output = Path(tempfile.mkdtemp(dir=LOCAL, prefix="exercise-large-"))
    for name in ("horizontal", "vertical", "pair", "corner", "classic", "lakes", "overflow",
                 "tour", "explore", "islands", "gauntlet", "ponds", "armies"):
        target = output / (name + ".scx")
        raw = course(source, name)
        subprocess.run([args.kit / "bin/coop-inspect.exe", "--variant", args.control.resolve(), target],
                       input=raw, check=True)
        if read(target) != raw:
            raise ValueError("Course did not round-trip")
    print(output)
