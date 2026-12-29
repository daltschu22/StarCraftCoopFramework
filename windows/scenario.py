"""Read the verified user pack. All diagnostic modifications stay under local/."""
from contextlib import contextmanager
import ctypes as c
import hashlib
from pathlib import Path
import struct
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / "local"
sys.path.insert(0, str(ROOT / "route"))
from session import MAPS, PACK, prepare

CHK = b"staredit\\scenario.chk"
DLL = LOCAL / "stormlib940" / "x64" / "StormLib.dll"
DIGEST = "93321f6f030be5d7d79eb4cbf433d6ef7e83ce20d47d8963717f207d54afbe16"
if not DLL.is_file() or hashlib.sha256(DLL.read_bytes()).hexdigest() != DIGEST:
    sys.exit("Run windows/get-stormlib.ps1 with x64 Windows Python to prepare StormLib 9.40")
lib = c.WinDLL(str(DLL), use_last_error=True)
H, U, P = c.c_void_p, c.c_uint32, c.c_char_p
for fn, signature in {
    "SFileOpenArchive": [c.c_wchar_p, U, U, c.POINTER(H)],
    "SFileOpenFileEx": [H, P, U, c.POINTER(H)],
    "SFileCloseArchive": [H],
    "SFileCloseFile": [H],
    "SFileReadFile": [H, H, U, c.POINTER(U), H],
    "SFileCreateFile": [H, P, c.c_uint64, U, U, U, c.POINTER(H)],
    "SFileWriteFile": [H, P, U, U],
    "SFileFinishFile": [H],
}.items():
    f = getattr(lib, fn)
    f.argtypes, f.restype = signature, c.c_bool
lib.SFileGetFileSize.argtypes, lib.SFileGetFileSize.restype = [H, c.POINTER(U)], U


def check(success):
    if not success:
        raise c.WinError(c.get_last_error())


@contextmanager
def archive(path, write=False):
    handle = H()
    check(lib.SFileOpenArchive(str(path), 0, 0 if write else 0x100, c.byref(handle)))
    try:
        yield handle
    finally:
        check(lib.SFileCloseArchive(handle))


def read(path):
    with archive(path) as handle:
        f = H()
        check(lib.SFileOpenFileEx(handle, CHK, 0, c.byref(f)))
        try:
            high = U()
            length = lib.SFileGetFileSize(f, c.byref(high))
            if high.value or not 0 < length <= 32 * 1024 * 1024:
                raise ValueError("Invalid scenario size")
            buffer, count = c.create_string_buffer(length), U()
            check(lib.SFileReadFile(f, buffer, length, c.byref(count), None))
            if count.value != length:
                raise ValueError("Short scenario read")
            return buffer.raw
        finally:
            check(lib.SFileCloseFile(f))


def scenario(mission):
    with tempfile.TemporaryDirectory(dir=LOCAL, prefix="inspect-") as directory:
        path, _ = prepare(Path(directory), PACK, mission, MAPS[mission]["map_sha256"])
        data = read(path)
    if hashlib.sha256(data).hexdigest() != MAPS[mission]["scenario_sha256"]:
        raise ValueError(f"{mission} scenario digest differs")
    return data


def sections(data):
    pos = 0
    while pos < len(data):
        name, size = struct.unpack_from("<4sI", data, pos)
        end = pos + 8 + size
        if end > len(data):
            raise ValueError(f"{name} extends past the end")
        yield name, data[pos + 8:end]
        pos = end


def triggers(data, name=b"TRIG"):
    for key, body in sections(data):
        if key == name:
            if len(body) % 2400:
                raise ValueError("Partial trigger")
            for pos in range(0, len(body), 2400):
                yield body[pos:pos + 2400]


def conditions(t):
    for pos in range(0, 320, 20):
        if not t[pos + 15]:
            break
        if not (t[pos + 17] & 2):
            yield struct.unpack_from("<IIIHBBBBH", t, pos)


def actions(t):
    for pos in range(320, 2368, 32):
        if not t[pos + 26]:
            break
        if not (t[pos + 28] & 2):
            yield struct.unpack_from("<IIIIIIHBBBBH", t, pos)


def describe(mission):
    data = scenario(mission)
    print(mission, "triggers", len(list(triggers(data))), "briefings", len(list(triggers(data, b"MBRF"))))
    for n, t in enumerate(triggers(data), 1):
        owners = ",".join(str(p + 1) for p, enabled in enumerate(t[2372:2399]) if enabled)
        cs = " ".join(f"{kind}({p},{op},{count},{unit},{var},L{loc})"
                      for loc, p, count, unit, op, kind, var, *_ in conditions(t))
        acts = " ".join(str(a[7]) + (f":{a[1]}" if a[7] in (9, 41) else
                        f":{a[5]}/{a[8]}" if a[7] == 13 else
                        f":{a[3]}" if a[7] == 4 else "") for a in actions(t))
        print(n, owners, cs, "->", acts)


if __name__ == "__main__":
    for chosen in sys.argv[1:]:
        describe(chosen)
