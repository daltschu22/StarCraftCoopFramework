# Prepare a local classic unit table

Run the offline reader from the repository root with x64 Python 3.10+ and the pinned StormLib already prepared for [scenario checks](../../../../windows/scenario.py). Replace the installation path with your own.

```powershell
python -B custom/engine/units/stock/extract.py 'E:\Program Files\StarCraft' --check-only
python -B custom/engine/units/stock/extract.py 'E:\Program Files\StarCraft'
```

The reader looks for `arr/units.dat` in `patch_rt.mpq` first, then `BrooDat.mpq` if the member is absent. To inspect the original expansion archive separately, add `--archive BrooDat.mpq --check-only`. The two versions may differ. This reads the local classic archives. The active Remastered game can load other data.

The reader checks the 19,876-byte layout and nine Marine values from [the classic DAT schema](../../../arsenal.mjs). It prints the source archive and SHA-256. The second command saves a verified private copy in `local/native-stock/units.dat`. Repeating the same extraction leaves that copy intact. A different existing file is refused. Keep this game asset local and out of distributed packs.
