"""Build a source + weights handoff, excluding private local sessions and installed envs."""
from pathlib import Path
import hashlib
import json
import os
import zipfile

REPO=Path(__file__).resolve().parent
candidates = ([Path(os.environ['KPOP_SAM3D_PROJECT'])] if os.environ.get('KPOP_SAM3D_PROJECT') else []) + [REPO/'extractor', *REPO.parents]
PROJECT=next((p for p in candidates if (p/'motion_extractor').is_dir() and (p/'models/sam3d/model.ckpt').is_file()), None)
if PROJECT is None:
    raise SystemExit('Missing model assets. Configure extractor/models or KPOP_SAM3D_PROJECT before building the full bundle.')
DEST=PROJECT/'dist'
DEST.mkdir(exist_ok=True)
archive=DEST/'KPOP-local-SAM3D-source-and-weights.zip'
files={}
def include(base,prefix,exclude=()):
    for path in base.rglob('*'):
        if not path.is_file():continue
        rel=path.relative_to(base)
        if any(part in {'.git','__pycache__','.venv','node_modules','local-data',*exclude} for part in rel.parts):continue
        if path.suffix in {'.pyc','.log'}:continue
        files[prefix+rel.as_posix()]=path
include(REPO,'KPOP-local/',exclude=('extractor','dist'))
for name in ['motion_extractor','vendor/sam_body4d','models','tests']:
    include(PROJECT/name,'KPOP-local/extractor/'+name+'/')
for name in ['sam3d_worker.py','sam3d_fast_inference.py','run_sam3d.ps1','requirements-runtime.txt','SAM3D追踪与提速说明.md']:
    files['KPOP-local/extractor/'+name]=PROJECT/name
for path in (REPO/'extractor').glob('*.md'):
    files['KPOP-local/extractor/'+path.name]=path
for name in ['README.md','manifest.json']:
    path=REPO/'extractor/models'/name
    if path.is_file():files['KPOP-local/extractor/models/'+name]=path
manifest=[]
with zipfile.ZipFile(archive,'w',allowZip64=True) as z:
    for name,path in sorted(files.items()):
        digest=hashlib.sha256()
        with path.open('rb') as stream,z.open(name,'w',force_zip64=True) as target:
            while chunk:=stream.read(4*1024*1024):
                digest.update(chunk);target.write(chunk)
        manifest.append({'path':name,'bytes':path.stat().st_size,'sha256':digest.hexdigest()})
    z.writestr('KPOP-local/manifest.json',json.dumps(manifest,ensure_ascii=False,indent=2))
with zipfile.ZipFile(archive) as z:
    error=z.testzip()
    if error:raise RuntimeError('ZIP CRC error: '+error)
checksum=hashlib.sha256()
with archive.open('rb') as f:
    while chunk:=f.read(8*1024*1024):checksum.update(chunk)
record={'zip':archive.name,'bytes':archive.stat().st_size,'sha256':checksum.hexdigest(),
        'files':len(manifest),'crc_check':'passed','contents':'frontend, server, extraction source, SAM3D/MHR/ONNX weights, licenses, environment snapshots',
        'not_included':'installed Windows/WSL Python runtime, NVIDIA drivers, user videos, local job tokens and logs'}
(DEST/'KPOP-local-bundle.json').write_text(json.dumps(record,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(record,ensure_ascii=True),flush=True)
