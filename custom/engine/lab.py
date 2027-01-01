"""Build new, private UMS fixtures. Use the header of your own Crosswind map."""
import ctypes as c
from hashlib import sha256
import importlib.util
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location(
    "crosswind", ROOT / "custom/scripting/examples/rts-map.py"
)
crosswind = importlib.util.module_from_spec(spec)
spec.loader.exec_module(crosswind)
from scenario import CHK, H, U, check, lib, read, sections


def archive(path, fields):
    data = b"".join(struct.pack("<4sI", k, len(v)) + v for k, v in fields.items())
    handle, member = H(), H()
    if path.exists():
        raise FileExistsError(path)
    lib.SFileCreateArchive.argtypes = [c.c_wchar_p, U, U, c.POINTER(H)]
    check(lib.SFileCreateArchive(str(path), 0, 8, c.byref(handle)))
    try:
        check(lib.SFileCreateFile(handle, CHK, 0, len(data), 0, 0, c.byref(member)))
        check(lib.SFileWriteFile(member, data, len(data), 0))
        check(lib.SFileFinishFile(member))
    finally:
        check(lib.SFileCloseArchive(handle))
    if read(path) != data:
        raise ValueError("Map did not reopen identically")
    print(path.name, "placements", len(fields[b"UNIT"]) // 36, "scenario", sha256(data).hexdigest())


def generate(dest, header, humans, scenario):
    with TemporaryDirectory(dir=dest) as temp:
        crosswind.make(Path(temp), header, humans, False)
        fields = dict(sections(read(Path(temp) / "Basin.scx")))
    name = scenario + (" Solo" if humans == 1 else " Pair")
    title = name.encode("ascii")
    description = {
        "Volley": b"Observe the air-defense volley.",
        "Ceiling": b"Observe the air-defense volley at maximum pressure.",
        "Pressure": b"Observe a volley on a crowded map.",
        "Grid": b"Observe the pylon fields.",
        "Crossing": b"Move the Marine past the water to the open ground on the right.",
    }[scenario]
    fields[b"STR "] = struct.pack("<HHH", 2, 6, 7 + len(title)) + title + b"\0" + description + b"\0"
    width, height = (64, 64) if scenario == "Crossing" else (256, 128)
    if scenario == "Pressure":
        height = 256
    terrain = bytearray(struct.pack("<H", 32) * (width * height))
    locations = bytearray(fields[b"MRGN"])
    units = bytearray()
    opening = bytearray()

    def place(owner, kind, x, y):
        if not 0 < x < width * 32 or not 0 < y < height * 32:
            raise ValueError("Placement out of bounds")
        row = bytearray(36)
        struct.pack_into("<IHHH", row, 0, len(units) // 36 + 1, x, y, kind)
        row[14], row[16] = 1, owner - 1
        units.extend(row)

    for slot in range(humans):
        x = 512 + slot * 1024
        y = 1024
        place(slot + 1, 214, x, y)
        if scenario == "Crossing":
            place(slot + 1, 0, x - 144, y)
            place(slot + 1, 106, x - 144, y + 256)
            for ty in range(28, 34):
                for tx in (x // 32 - 1, x // 32):
                    struct.pack_into("<H", terrain, (ty * width + tx) * 2, 96)
        struct.pack_into("<IIII", locations, slot * 20, x - 16, y - 16, x + 16, y + 16)
        row = bytearray(2400)
        row[2372 + slot] = 1
        row[15] = 22
        struct.pack_into("<IIIIIIHBBBBH", row, 320, slot + 1, 0, 0, 0, 0, 0, 0, 10, 0, 4, 0, 0)
        opening.extend(row)
    place(6, 214, 320, 192)
    place(6, 111, 320, 192)
    if scenario == "Grid":
        # The completed-pylon order creates its field on every peer.
        # The unit and its field together can occupy two shared sprites.
        for col in range(65):
            for row in range(40):
                place(1 + (col + row) % humans, 156, (56 + col * 3) * 32, (5 + row * 3) * 32)
    if scenario in ("Volley", "Ceiling", "Pressure"):
        # Passive air targets and stock missile turrets. No Lua damage,
        # projectile objects or custom weapon tables enter this test.
        rows, start = (32, 12) if scenario == "Volley" else (41, 4)
        for col in range(20):
            for row in range(rows):
                x, y = (5 + col * 12) * 32, (start + row * 3) * 32
                place(1 + col % humans, 124, x, y)
                place(6, 42, x + 192, y)
    if scenario == "Pressure":
        # Use the lower half for static unit sprites and pure map sprites.
        # Keep within the standard unit and lone-sprite budgets.
        for i in range(1700):
            place(1 + i % humans, 0, (5 + i % 85 * 2) * 32, (141 + i // 85 * 2) * 32)
        fields[b"THG2"] = b"".join(
            struct.pack("<HHHBxxB", 0, (3 + i % 55 * 4) * 32, (192 + i // 55 * 3) * 32, 11, 0x10)
            for i in range(990)
        )
    struct.pack_into("<IIII", locations, 63 * 20, 0, 0, width * 32, height * 32)
    fields.update({
        b"DIM ": struct.pack("<HH", width, height), b"MTXM": terrain,
        b"MASK": b"\xff" * (width * height), b"UNIT": units, b"MRGN": locations,
        b"TRIG": opening + crosswind.triggers(False)[2400:],
    })
    archive(dest / (name + ".scx"), fields)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Use python custom/engine/lab.py PATH_TO_BASIN.scx NEW_FOLDER")
    template, folder = [Path(arg).resolve() for arg in sys.argv[1:]]
    header = dict(sections(read(template)))[b"VCOD"]
    if len(header) != 1040:
        sys.exit("Expected the Crosswind map's editor header")
    folder.mkdir()
    for count in (1, 2):
        for scenario in ("Crossing", "Volley", "Grid", "Ceiling", "Pressure"):
            generate(folder, header, count, scenario)
