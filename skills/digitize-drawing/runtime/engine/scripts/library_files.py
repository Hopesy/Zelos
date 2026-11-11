"""Inspect an explicitly supplied symbol library without modifying it."""
from pathlib import Path
import hashlib
import json
import xml.etree.ElementTree as ET


def inspect_library(directory):
    root = Path(directory).resolve()
    if not root.is_dir():
        raise ValueError(f'External symbol library directory does not exist: {root}')
    if (root / 'catalog.json').exists() and (root / 'revisions').is_dir():
        raise ValueError('Use an XDTrace task snapshot or exported library, not the application catalog/revisions store')
    manifests = sorted(root.rglob('manifest.json'))
    if not manifests:
        raise ValueError('Selected external symbol library is empty; supply --library with manifest.json and SVG files')
    records = {}
    for file in sorted(root.rglob('*')):
        if not file.resolve().is_relative_to(root):
            raise ValueError(f'Library file escapes its root: {file}')
        if not file.is_file():
            continue
        data = file.read_bytes()
        records[file.relative_to(root).as_posix()] = {
            'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)
        }
        if file.suffix.lower() == '.svg':
            ET.fromstring(data)
    variants = 0
    for manifest in manifests:
        value = json.loads(manifest.read_text(encoding='utf-8-sig'))
        if not value.get('variants'):
            raise ValueError(f'Empty manifest: {manifest}')
        names, ids = set(), set()
        for variant in value['variants']:
            relative = Path(variant['svgFile'])
            target = (manifest.parent / relative).resolve()
            if relative.is_absolute() or '..' in relative.parts or not target.is_relative_to(root) or not target.is_file() or target.suffix.lower() != '.svg':
                raise ValueError(f'Invalid library reference: {target}')
            if variant['name'] in names or variant['id'] in ids:
                raise ValueError(f'Duplicate variant identity: {manifest}')
            names.add(variant['name'])
            ids.add(variant['id'])
            variants += 1
    return {'files': records, 'manifests': len(manifests), 'variants': variants}
