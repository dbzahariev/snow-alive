"""Create a Chrome Web Store ZIP without changing the source release or local ID."""
from pathlib import Path
import argparse
import copy
import hashlib
import json
import re
import zipfile

root = Path(__file__).resolve().parent.parent
version = json.loads((root / "package.json").read_text(encoding="utf-8"))["version"]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source", nargs="?", type=Path,
                    default=root / "releases" / f"SnowAlive-v{version}.zip",
                    help="Approved release ZIP (defaults to the current package version)")
args = parser.parse_args()
source = args.source.resolve()
archive = source.with_name(source.stem + "-store.zip")
checksum = archive.with_suffix(archive.suffix + ".sha256")
if archive.exists() or checksum.exists():
    raise SystemExit("Store output already exists; preserve it or choose another source name.")
source_hash = hashlib.sha256(source.read_bytes()).hexdigest()
with zipfile.ZipFile(source) as original:
    infos = original.infolist()
    names = original.namelist()
    if len(names) != len(set(names)) or "manifest.json" not in names:
        raise SystemExit("Expected unique entries and a root manifest.json.")
    before = json.loads(original.read("manifest.json"))
    expected = dict(before)
    expected.pop("key", None)
    # Preserve the original formatting when key is a single-line nonfinal field.
    raw = original.read("manifest.json")
    data = re.sub(rb'(?m)^[ \t]*"key"[ \t]*:[^\n]*,[ \t\r]*\n', b"", raw, count=1)
    if json.loads(data) != expected:
        data = (json.dumps(expected, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    with zipfile.ZipFile(archive, "x", compression=zipfile.ZIP_DEFLATED,
                         compresslevel=9) as output:
        for info in infos:
            output.writestr(copy.copy(info), data if info.filename == "manifest.json"
                            else original.read(info.filename))
    with zipfile.ZipFile(archive) as output:
        assert output.namelist() == names, "Archive entry list changed"
        assert output.testzip() is None, "ZIP integrity failure"
        assert json.loads(output.read("manifest.json")) == expected
        assert "key" not in json.loads(output.read("manifest.json"))
        for name in names:
            if name != "manifest.json":
                assert output.read(name) == original.read(name), name
assert hashlib.sha256(source.read_bytes()).hexdigest() == source_hash
digest = hashlib.sha256(archive.read_bytes()).hexdigest()
checksum.write_text(f"{digest}  {archive.name}\n", encoding="ascii")
print(json.dumps({"path": str(archive), "bytes": archive.stat().st_size,
                  "sha256": digest, "sourceUnchanged": True,
                  "entries": len(names), "onlyChange": "manifest.json: removed key"},
                 indent=2))
