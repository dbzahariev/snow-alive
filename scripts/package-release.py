"""Package only the audited production tree; no repository/development files."""
from pathlib import Path
import hashlib,json,zipfile
root=Path(__file__).resolve().parent.parent
report=json.loads((root/'docs/v1.0.0-build-audit.json').read_text(encoding='utf-8'))
entries=sorted(report['files'],key=lambda f:(f['path']!='manifest.json',f['path']))
out=root/'releases';out.mkdir(exist_ok=True)
archive=out/'SnowAlive-v1.0.0.zip'
with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as package:
 for entry in entries:
  path=entry['path'];data=(root/'dist'/path).read_bytes()
  assert hashlib.sha256(data).hexdigest()==entry['sha256'],path
  info=zipfile.ZipInfo(path,(2026,12,13,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED;info.external_attr=0o100644<<16
  package.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
with zipfile.ZipFile(archive) as package:
 assert package.namelist()[0]=='manifest.json'
 assert set(package.namelist())=={f['path'] for f in entries}
 assert package.testzip() is None
 assert json.loads(package.read('manifest.json'))['version']=='1.0.0'
 for entry in entries:assert hashlib.sha256(package.read(entry['path'])).hexdigest()==entry['sha256']
digest=hashlib.sha256(archive.read_bytes()).hexdigest()
(out/'SnowAlive-v1.0.0.zip.sha256').write_text(f'{digest}  {archive.name}\n',encoding='ascii')
result={'path':str(archive),'bytes':archive.stat().st_size,'sha256':digest,'entries':len(entries),'manifestAtRoot':True,'payloadMatchesAuditedBuild':True,'icon128Present':report['icon128Present']}
(root/'docs/v1.0.0-package.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
print(json.dumps(result,indent=2))
