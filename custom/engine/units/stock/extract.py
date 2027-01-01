"""Read the installed classic unit table for private offline editing."""
import argparse
import ctypes as c
from hashlib import sha256
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[4]
OUTPUT = ROOT / "local" / "native-stock" / "units.dat"
ARCHIVES = ("patch_rt.mpq", "BrooDat.mpq")
SIZE = 19_876

# Row zero of the classic field-major layout, as in custom/arsenal.mjs.
MARINE = {
    "shieldsEnabled": (2472, 1, 0),
    "hitPoints256": (3156, 4, 40 * 256),
    "groundWeapon": (5892, 1, 0),
    "airWeapon": (6348, 1, 0),
    "armor": (8856, 1, 0),
    "minerals": (14860, 2, 50),
    "gas": (15316, 2, 0),
    "buildTime": (15772, 2, 360),
    "supplyRequiredHalf": (17140, 1, 2),
}


def marine_stats(data):
    if len(data) != SIZE:
        raise ValueError("Expected a 19,876-byte classic Brood War units.dat")
    stats = {}
    for name, (start, width, expected) in MARINE.items():
        value = int.from_bytes(data[start:start + width], "little")
        if value != expected:
            raise ValueError(f"Unexpected Marine {name} (wanted {expected}, found {value})")
        stats[name] = value
    return stats


def read_installed(install, source):
    # Use the same pinned, hash-checked x64 StormLib as the scenario reader.
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(ROOT / "windows"))
    from scenario import H, U, archive, check, lib

    for name in (source,) if source else ARCHIVES:
        path = install / name
        if not path.is_file():
            continue
        with archive(path, write=False) as handle:
            file = H()
            if not lib.SFileOpenFileEx(handle, b"arr\\units.dat", 0, c.byref(file)):
                if c.get_last_error() == 2:  # ERROR_FILE_NOT_FOUND
                    continue
                raise c.WinError(c.get_last_error())
            try:
                high = U()
                size = lib.SFileGetFileSize(file, c.byref(high))
                if high.value or size != SIZE:
                    raise ValueError(f"Unexpected units.dat size in {name}")
                data, count = c.create_string_buffer(size), U()
                check(lib.SFileReadFile(file, data, size, c.byref(count), None))
                if count.value != size:
                    raise OSError(f"Incomplete units.dat in {name}")
                return name, data.raw
            finally:
                check(lib.SFileCloseFile(file))
    raise FileNotFoundError("No classic arr/units.dat in the selected installed MPQ archives")


def save_copy(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        with path.open("xb") as output:
            output.write(data)
    except FileExistsError:
        if not path.is_file() or path.read_bytes() != data:
            raise ValueError("The output already exists with different contents. Keep it intact.")
        return "unchanged"
    if path.read_bytes() != data:
        raise OSError("The local copy did not verify")
    return "created"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("install", type=Path, help="Path to your local StarCraft installation")
    parser.add_argument("--archive", choices=ARCHIVES, help="Select one installed archive")
    parser.add_argument("--check-only", action="store_true", help="Report without saving a copy")
    args = parser.parse_args()
    source, data = read_installed(args.install, args.archive)
    stats = marine_stats(data)
    report = {"archive": source, "member": "arr/units.dat", "bytes": len(data),
              "sha256": sha256(data).hexdigest(), "marine": stats}
    if not args.check_only:
        dest = OUTPUT.resolve()
        if not dest.is_relative_to((ROOT / "local").resolve()) or dest.is_relative_to(args.install.resolve()):
            raise ValueError("Expected an output within local/ outside the installation")
        report["status"] = save_copy(OUTPUT, data)
        report["copy"] = OUTPUT.relative_to(ROOT).as_posix()
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError) as error:
        sys.exit(str(error))
