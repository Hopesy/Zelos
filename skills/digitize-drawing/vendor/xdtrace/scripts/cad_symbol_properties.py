"""CAD projection of MCDESIGN symbol identity, version 1.

INSERTs carry invisible, editable ATTRIBs; all object graphics and exact-member
GROUPs carry the same named XDATA payload. The exchange JSON remains semantic:
these fields are derived from objects and embeddedSymbolReference on every build.
"""
import json

APPID = 'XDTRACE_SYMBOL'
FIELDS = {
    'objectId': 'XDTRACE_OBJECT_ID',
    'symbolName': 'XDTRACE_SYMBOL_NAME',
    'symbolType': 'XDTRACE_SYMBOL_TYPE',
    'libraryName': 'XDTRACE_LIBRARY_NAME',
    'symbolKey': 'XDTRACE_SYMBOL_KEY',
    'variantKey': 'XDTRACE_VARIANT_KEY',
}


def read_properties(entity):
    """Validate our entire projection; foreign custom data still needs a mapping."""
    data = None
    if entity.xdata:
        if set(entity.xdata.data) != {APPID}:
            raise ValueError('Custom entity data requires a documented typed extension')
        tags = list(entity.get_xdata(APPID))
        if not tags or tags[0] != (1070, 1) or any(t.code != 1000 for t in tags[1:]):
            raise ValueError('Invalid XDTrace symbol properties version or payload')
        try:
            data = json.loads(''.join(t.value for t in tags[1:]))
        except (ValueError, TypeError) as exc:
            raise ValueError('Invalid XDTrace symbol properties JSON') from exc
        if (not isinstance(data, dict) or set(data) != set(FIELDS)
                or any(not isinstance(v, str) for v in data.values())
                or not data['objectId'] or not data['symbolType']):
            raise ValueError('Invalid XDTrace symbol properties fields')
    if entity.dxftype() == 'INSERT':
        attributes = entity.attribs
        if data is None and attributes:
            raise ValueError('Native attribute ownership requires an explicit semantic mapping')
        if data is not None:
            expected = {tag: data[key] for key, tag in FIELDS.items()}
            actual = {a.dxf.tag: a.dxf.text for a in attributes}
            if len(attributes) != len(FIELDS) or actual != expected:
                raise ValueError('XDTrace symbol ATTRIB values differ from identity metadata')
            if any(a.dxf.get('flags', 0) != 1 or a.xdata or a.has_extension_dict
                   or a.has_embedded_mtext_entity for a in attributes):
                raise ValueError('XDTrace symbol ATTRIBs must be invisible plain attributes')
    return data


def _write_properties(entity, data):
    if entity.has_xdata(APPID):
        if read_properties(entity) != data:
            raise ValueError('Graphic belongs to multiple symbol instances: ' + data['objectId'])
        return
    # ASCII escapes keep every XDATA string below DXF's 255-byte limit, including
    # Chinese names. Reassemble chunks before decoding to preserve Unicode.
    payload = json.dumps(data, ensure_ascii=True, separators=(',', ':'))
    if len(payload) > 15000:
        raise ValueError('Symbol properties exceed the native XDATA size limit')
    entity.set_xdata(APPID, [(1070, 1), *[(1000, payload[i:i + 240]) for i in range(0, len(payload), 240)]])
    if entity.dxftype() == 'INSERT':
        for key, tag in FIELDS.items():
            entity.add_attrib(tag, data[key], entity.dxf.insert,
                              dxfattribs={'flags': 1, 'height': 1, 'layer': entity.dxf.layer})


def write_symbol_properties(doc, package, entities):
    symbols = {s['symbolKey']: s for s in package.get('embeddedSymbolReference', {}).get('symbols', [])}
    groups = {}
    for _, group in doc.groups:
        groups.setdefault(frozenset(e.dxf.handle for e in group), []).append(group)
    for obj in package.get('objects', []):
        symbol = symbols.get(obj.get('matchedSymbolKey'), {})
        data = {
            'objectId': obj['objectId'],
            'symbolName': symbol.get('symbolName', obj.get('properties', {}).get('symbolName', '')),
            'symbolType': symbol.get('symbolType') or obj['objectType'],
            'libraryName': symbol.get('libraryName', ''),
            'symbolKey': obj.get('matchedSymbolKey', ''),
            'variantKey': obj.get('matchedVariantKey', ''),
        }
        if any(not isinstance(v, str) or '\n' in v or '\r' in v or '\x00' in v for v in data.values()):
            raise ValueError('Symbol properties must contain single-line text')
        members = [e for key in obj.get('graphicElementRefs', []) for e in entities[key]]
        if not members:
            continue
        if APPID not in doc.appids:
            doc.appids.new(APPID)
        for entity in members:
            _write_properties(entity, data)
        for group in groups.get(frozenset(e.dxf.handle for e in members), []):
            _write_properties(group, data)
