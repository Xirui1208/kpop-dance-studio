"""Build the GitHub Pages viewer from local project files. Python 3.9+."""
import argparse
from base64 import b64encode
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs' / 'index.html'
SCRIPTS = ('vendor/stage4.js', 'motion.js', 'stage.js', 'stage-adapter.js',
           'compare.js', 'extract.js', 'upload.js', 'pages/viewer.js')


def read(name):
    return (ROOT / name).read_text(encoding='utf-8')


def encode(data):
    return b64encode(data).decode('ascii')


def component_source():
    # Package only renderer code and license files, excluding local dependencies and media.
    stage = ROOT / 'stage4'
    files = [stage / f for f in ('README.md', 'package.json', 'package-lock.json',
                                  'tsconfig.json', 'vite.config.ts')]
    files += list((stage / 'licenses').glob('*.txt'))
    files += [f for f in (stage / 'src').rglob('*') if f.suffix in {'.ts', '.tsx', '.css'}]
    files.append(stage / 'src/assets/UAL-Mannequin.glb')
    stream = BytesIO()
    with ZipFile(stream, 'w') as bundle:
        for file in sorted(files):
            if file.is_symlink() or not file.resolve().is_relative_to(stage):
                raise ValueError(f'Unexpected component path: {file.name}')
            info = ZipInfo(file.relative_to(ROOT).as_posix())
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            bundle.writestr(info, file.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=7)
    return encode(stream.getvalue())


def build():
    html = read('pages/template.html')
    css = read('studio.css').replace('url("assets/studio.jpg")', 'var(--studio-photo)')
    image = encode((ROOT / 'assets/studio.jpg').read_bytes())
    css += '\n:root{--studio-photo:url("data:image/jpeg;base64,' + image + '")}\n'
    for asset in ['vision_bundle.mjs', 'pose_landmarker_lite.task',
                  'wasm/vision_wasm_internal.wasm', 'wasm/vision_wasm_internal.js',
                  'wasm/vision_wasm_nosimd_internal.wasm', 'wasm/vision_wasm_nosimd_internal.js']:
        if not (OUT.parent / 'vendor/vision' / asset).is_file():
            raise FileNotFoundError(asset)
    scripts = []
    for path in SCRIPTS:
        code = read(path)
        if '</script' in code.lower():
            raise ValueError(f'Cannot inline a closing script tag in {path}')
        scripts.append('<script>\n' + code + '\n</script>')
    for token, value in [('/* STYLES */', css), ('STAGE_SOURCE', component_source()),
                         ('<!-- SCRIPTS -->', '\n'.join(scripts))]:
        if html.count(token) != 1:
            raise ValueError(f'Expected one copy of {token} in template')
        html = html.replace(token, value)
    return html.encode('utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Verify the committed viewer is up to date')
    args = parser.parse_args()
    content = build()
    if args.check:
        if not OUT.is_file() or OUT.read_bytes() != content:
            raise SystemExit('Rebuild docs/index.html with python3 pages/build.py')
        print('GitHub Pages viewer is up to date.')
    else:
        OUT.parent.mkdir(exist_ok=True)
        OUT.write_bytes(content)
        print(f'Built docs/index.html ({len(content)} bytes).')
