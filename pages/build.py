"""Sync the retired Pages URL notice; the active application runs locally."""
import argparse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs/index.html'


def build():
    return (ROOT / 'pages/template.html').read_bytes()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    content = build()
    if args.check:
        if not OUT.is_file() or OUT.read_bytes() != content:
            raise SystemExit('Run python pages/build.py to update the migration notice.')
        print('Migration notice is up to date.')
    else:
        OUT.write_bytes(content)
        print('Updated retired Pages migration notice.')
