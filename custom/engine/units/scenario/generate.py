"""Build a stock-only, single-player UMS control map for the extended unit lab."""
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import lab
from scenario import read, sections

# Location numbers are one-based. Positions are centers in map pixels.
MARKERS = (
    ("Camera", 1024, 1024),
    ("Line A", 1088, 1040),
    ("Line B", 1184, 1040),
    ("Spare A", 1088, 960),
    ("Spare B", 1184, 960),
    ("Target", 1616, 1024),
)


def placements():
    rows = bytearray()

    def add(player, kind, x, y):
        if not 0 <= kind < 228:
            raise ValueError("Only stock units belong in the map")
        row = bytearray(36)
        struct.pack_into("<IHHH", row, 0, len(rows) // 36 + 1, x, y, kind)
        row[14], row[16] = 1, player - 1
        rows.extend(row)

    add(1, 214, *MARKERS[0][1:])
    add(1, 0, 992, 1040)       # Marine at the left of the test line.
    add(1, 111, 832, 976)     # Barracks with room for a training exit.
    add(1, 106, 576, 976)
    for x in (432, 560, 688, 816):
        add(1, 109, x, 1184)
    add(6, 214, *MARKERS[-1][1:])
    add(6, 109, *MARKERS[-1][1:])
    return rows


def labels():
    strings = [
        "Roster",
        "Select each soldier, then attack the enemy Supply Depot to the east. "
        "Then bring a stock Marine back to the Command Center. Keep that building alive.",
        "Target destroyed. Inspect your squad, then bring a stock Marine to the Command Center.",
    ]
    locations = bytearray(255 * 20)
    for index, (name, x, y) in enumerate(MARKERS):
        strings.append(name)
        struct.pack_into("<IIIIH", locations, index * 20, x - 16, y - 16, x + 16, y + 16, len(strings))
    strings.append("Return to base")
    struct.pack_into("<IIIIH", locations, 6 * 20, 448, 848, 704, 1104, len(strings))
    struct.pack_into("<IIII", locations, 63 * 20, 0, 0, 2048, 2048)
    table = bytearray(2 + 2 * len(strings))
    struct.pack_into("<H", table, 0, len(strings))
    for index, value in enumerate(strings, 1):
        struct.pack_into("<H", table, 2 * index, len(table))
        table.extend(value.encode("ascii") + b"\0")
    return table, locations


def triggers():
    opening, destroyed = bytearray(2400), bytearray(2400)
    opening[2372] = destroyed[2372] = 1  # P1 only, each fires once.
    opening[15] = 22  # Always.
    struct.pack_into("<I22xBxB", opening, 320, 1, 10, 4)  # Center View.
    for resource in (0, 1):
        # Set Resources for P1, Set To, minerals or gas.
        struct.pack_into("<IIHBBB", opening, 368 + 32 * resource, 0, 2000, resource, 26, 7, 4)
    struct.pack_into("<I18xBxB", opening, 420, 2, 12, 4)  # Mission objectives.

    # P6 commands exactly zero Supply Depots. Leave the map running so the
    # operator can inspect selection, HP and counts after the target falls.
    struct.pack_into("<IIIHBB", destroyed, 0, 0, 5, 0, 109, 10, 2)
    struct.pack_into("<I18xBxB", destroyed, 324, 3, 9, 4)
    win, loss = bytearray(2400), bytearray(2400)
    win[2372] = loss[2372] = 1
    win[:20] = destroyed[:20]
    struct.pack_into("<IIIHBB", win, 20, 7, 0, 1, 0, 0, 3)  # Bring a stock Marine home.
    struct.pack_into("<IIIHBB", win, 40, 0, 0, 1, 106, 0, 2)  # Command Center still standing.
    struct.pack_into("<IIIHBB", loss, 0, 0, 0, 0, 106, 10, 2)
    win[346], loss[346] = 1, 2
    return opening + destroyed + win + loss


def generate(source, destination):
    headers = [data for key, data in sections(read(source)) if key == b"VCOD"]
    if len(headers) != 1 or len(headers[0]) != 1040:
        raise ValueError("Expected one Crosswind editor header")
    destination.mkdir()
    # Build fresh standard UMS sections. Nothing else from the input survives.
    with TemporaryDirectory(dir=destination) as temp:
        lab.crosswind.make(Path(temp), headers[0], 1, False)
        fields = dict(sections(read(Path(temp) / "Basin.scx")))
    fields[b"STR "], fields[b"MRGN"] = labels()
    fields[b"UNIT"] = placements()
    fields[b"MTXM"] = struct.pack("<H", 32) * 4096
    fields[b"TRIG"] = triggers()
    output = destination / "Roster.scx"
    lab.archive(output, fields)
    return output


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Use python custom/engine/units/scenario/generate.py PATH_TO_BASIN.scx NEW_FOLDER")
    generate(*[Path(value).resolve() for value in sys.argv[1:]])
