"""Read only the installed English campaign table and mission definitions.

The comparison needs no downloads of game data. Each scenario stays in
memory and its caller reports counts, digests and action positions.
"""
from contextlib import contextmanager
import csv
import ctypes as c
import hashlib
import json
from pathlib import Path
import re
import struct

from scenario import LOCAL, ROOT

INSTALL = Path(r"C:\Program Files (x86)\StarCraft")
H, U, P = c.c_void_p, c.c_uint32, c.c_char_p
EN_US = 2


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def library(install):
    identity = json.loads((ROOT / "evidence" / "identity.json").read_text(encoding="utf8"))
    if digest(install / "x86_64" / "StarCraft.exe") != identity["x86_64"]["pe_sha"]:
        raise ValueError("Expected the recorded StarCraft 13515 client")
    dll = LOCAL / "compare" / "CascLib.dll"
    stamp = dll.with_suffix(".sha256")
    if not stamp.exists() or digest(dll) != stamp.read_text(encoding="ascii").strip().lower():
        raise ValueError("Build the comparison reader with windows/build-reference.ps1")
    lib = c.WinDLL(str(dll), use_last_error=True)
    for name, params in {
        "CascOpenStorage": [c.c_wchar_p, U, c.POINTER(H)],
        "CascCloseStorage": [H],
        "CascOpenFile": [H, P, U, U, c.POINTER(H)],
        "CascGetFileSize": [H, c.POINTER(U)],
        "CascReadFile": [H, H, U, c.POINTER(U)],
        "CascCloseFile": [H],
    }.items():
        fn = getattr(lib, name)
        fn.argtypes = params
        fn.restype = U if name == "CascGetFileSize" else c.c_bool
    return lib


@contextmanager
def campaign(install=INSTALL):
    lib, storage = library(install), H()
    if not lib.CascOpenStorage(str(install), EN_US, c.byref(storage)):
        raise c.WinError(c.get_last_error())

    def read(name):
        file = H()
        if not lib.CascOpenFile(storage, name.encode("ascii"), EN_US, 0, c.byref(file)):
            raise OSError(f"Missing installed file {name}")
        try:
            high = U()
            size = lib.CascGetFileSize(file, c.byref(high))
            if high.value or not 0 < size <= 16 * 1024 * 1024:
                raise ValueError("Unexpected campaign file size")
            buffer, actual = c.create_string_buffer(size), U()
            if not lib.CascReadFile(file, buffer, size, c.byref(actual)) or actual.value != size:
                raise OSError(f"Could not read the installed {name}")
            return buffer.raw
        finally:
            lib.CascCloseFile(file)

    try:
        data = read(r"arr\mapdata.tbl")
        count, = struct.unpack_from("<H", data)
        if count != 65:
            raise ValueError("Unexpected campaign index")
        names = [data[i:].split(b"\0")[0].decode("ascii") for i in struct.unpack_from("<65H", data, 2)]
        if names[:2] != ["null", r"campaign\terran\tutorial"] or len(set(names)) != count:
            raise ValueError("Unexpected starting entries")

        def mission(index):
            name = names[index]
            if not re.fullmatch(r"campaign\\(?:exp)?(?:terran|protoss|zerg)\\[a-z0-9]+", name):
                raise ValueError("Unexpected mission name")
            return name, read("locales\\enUS\\Assets\\" + name + r"\staredit\scenario.chk")

        yield mission
    finally:
        lib.CascCloseStorage(storage)


def mapping():
    with (ROOT / "route" / "bridge.tsv").open(encoding="utf8") as f:
        for row in csv.DictReader(f, delimiter="\t"):
            name, candidates = row["map"], row["candidate_indices"]
            if candidates == "52-57" and name.startswith("BZ04"):
                index = 52 + int(row["p4_centers"]) + int(row["p8_centers"])
            elif candidates == "44-45" and name in ("BT05a", "BT05b"):
                index = 44 if name.endswith("a") else 45
            else:
                index = int(candidates)
            yield name, index
