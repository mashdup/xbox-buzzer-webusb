#!/usr/bin/env python3
"""Build demo.html by inlining src/buzzers.js into demo.template.html.

Run from anywhere:  python3 scripts/build_demo.py
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MARKER = '/*__BUZZERS_JS__*/'


def main() -> None:
    lib = (ROOT / 'src' / 'buzzers.js').read_text(encoding='utf-8')
    tpl = (ROOT / 'demo.template.html').read_text(encoding='utf-8')
    if tpl.count(MARKER) != 1:
        raise SystemExit(f'demo.template.html must contain {MARKER} exactly once')
    (ROOT / 'demo.html').write_text(tpl.replace(MARKER, lib), encoding='utf-8')
    print('wrote demo.html')


if __name__ == '__main__':
    main()
