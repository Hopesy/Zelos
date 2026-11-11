"""Validate skill assets and, when supplied, an external symbol library."""
from pathlib import Path
import argparse
import hashlib
import json
from library_files import inspect_library

SKILL = Path(__file__).resolve().parents[1]


def check_files(root, records):
    for name, expected in records.items():
        file = (root / name).resolve()
        if not file.is_relative_to(root) or not file.is_file():
            raise ValueError(f'Missing or invalid asset: {name}')
        if hashlib.sha256(file.read_bytes()).hexdigest() != expected:
            raise ValueError(f'Asset hash mismatch: {name}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--library', type=Path, help='Optional external library or XDTrace task snapshot')
    parser.add_argument('--snapshot-index', type=Path, help='Optional input/library_snapshot.json for exact hash verification')
    args = parser.parse_args()
    if args.snapshot_index and not args.library:
        parser.error('--snapshot-index requires --library')
    if (SKILL / 'assets/symbol-library').exists() or (SKILL / 'assets/library_index.json').exists():
        raise ValueError('External-library skill must not contain bundled symbol data')
    package = json.loads((SKILL / 'package_hashes.json').read_text(encoding='utf8'))
    check_files(SKILL, package['files'])
    actual = {p.relative_to(SKILL).as_posix() for p in SKILL.rglob('*') if p.is_file()
              and p.name != 'package_hashes.json' and '__pycache__' not in p.parts
              and p.suffix not in {'.pyc', '.pyo'}}
    if actual != set(package['files']):
        raise ValueError('Skill package file list differs from package_hashes.json')
    result = {'symbol_source': 'external', 'bundled_symbols': 0,
              'package_files_verified': len(actual), 'cad_backend': 'recad_http'}
    if args.library:
        library = inspect_library(args.library)
        if args.snapshot_index:
            expected = json.loads(args.snapshot_index.read_text(encoding='utf-8-sig'))['files']
            if library['files'] != expected:
                raise ValueError('External library differs from the recorded task snapshot')
        result['external_library'] = {'files': len(library['files']), 'manifests': library['manifests'],
                                      'variants': library['variants'], 'hashes_and_svg_xml': 'pass',
                                      'snapshot_hashes': 'pass' if args.snapshot_index else 'not_requested'}
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
