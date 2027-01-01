"""Offline regression checks against the packed scenario. No game process needed."""
from hashlib import sha256
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory
from unittest import TestCase

sys.dont_write_bytecode = True
from generate import generate
from scenario import LOCAL, actions, conditions, read, sections, triggers


def verify(source):
    check = TestCase()
    before = sha256(source.read_bytes()).digest()
    with TemporaryDirectory(dir=LOCAL) as temp:
        first, other = (Path(temp) / name for name in ("one", "two"))
        output = generate(source, first)
        check.assertEqual(list(first.iterdir()), [output])
        data = read(output)
        # Regeneration on a second input carrying the same header must ignore
        # the former map's own terrain, units, locations, text and triggers.
        check.assertEqual(read(generate(output, other)), data)
        with check.assertRaises(FileExistsError):
            generate(source, first)
        check.assertEqual(read(output), data)
    check.assertEqual(sha256(source.read_bytes()).digest(), before)

    fields = dict(sections(data))
    check.assertEqual(fields[b"VCOD"], dict(sections(read(source)))[b"VCOD"])
    check.assertEqual(fields[b"OWNR"], bytes([6, 0, 0, 0, 0, 5] + [0] * 6))
    check.assertEqual(fields[b"DIM "], struct.pack("<HH", 64, 64))
    check.assertEqual(fields[b"MTXM"], struct.pack("<H", 32) * 4096)
    check.assertEqual(fields[b"THG2"], b"")
    check.assertEqual(len(fields[b"PUNI"]), 5700)
    check.assertEqual(len(fields[b"UNIx"]), 4168)
    check.assertEqual(list(struct.iter_unpack("<4xHHH6xB19x", fields[b"UNIT"])), [
        (1024, 1024, 214, 0), (992, 1040, 0, 0), (832, 976, 111, 0),
        (576, 976, 106, 0), (432, 1184, 109, 0), (560, 1184, 109, 0),
        (688, 1184, 109, 0), (816, 1184, 109, 0),
        (1616, 1024, 214, 5), (1616, 1024, 109, 5),
    ])
    centers = [((l + r) // 2, (t + b) // 2)
               for l, t, r, b in struct.iter_unpack("<IIII4x", fields[b"MRGN"])]
    check.assertEqual(centers[:7], [(1024, 1024), (1088, 1040), (1184, 1040),
                                    (1088, 960), (1184, 960), (1616, 1024), (576, 976)])

    records = list(triggers(data))
    for row in records:
        check.assertEqual(row[2372:2399], bytes([1]) + bytes(26))
    check.assertEqual([[a[7] for a in actions(t)] for t in records], [[10, 26, 26, 12], [9], [1], [2]])
    opening = list(actions(records[0]))
    check.assertEqual(opening[0][0], 1)
    check.assertEqual([a[4:9] for a in opening[1:3]], [(0, 2000, 0, 26, 7), (0, 2000, 1, 26, 7)])
    target = (0, 5, 0, 109, 10, 2)
    check.assertEqual([[c[:6] for c in conditions(t)] for t in records], [
        [(0, 0, 0, 0, 0, 22)], [target],
        [target, (7, 0, 1, 0, 0, 3), (0, 0, 1, 106, 0, 2)], [(0, 0, 0, 106, 10, 2)],
    ])
    print("Stock UMS roster checks passed")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Use python custom/engine/units/scenario/check.py PATH_TO_BASIN.scx")
    verify(Path(sys.argv[1]).resolve())
