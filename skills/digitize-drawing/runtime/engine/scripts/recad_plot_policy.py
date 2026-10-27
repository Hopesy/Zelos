"""Validate portable monochrome plot semantics against the declared CTB bytes."""
import base64
from io import BytesIO
from ezdxf.addons import acadctb
from recad_client import digest


def plot_policy(data, settings, doc=None):
    reference = settings.get('plotStyleAssetRef')
    policy = {'colorMode': 'monochrome', 'lineweight': 'entity', 'lineType': 'entity',
              'screening': 100, 'lineCap': 'round', 'lineJoin': 'round', 'version': 1}
    if not reference:
        return {**policy, 'source': 'explicit_recad_monochrome_policy'}
    asset = next(a for a in data.get('assets', []) if a['assetId'] == reference)
    payload = base64.b64decode(asset['content'], validate=True)
    if asset['role'] != 'PlotStyle' or digest(payload) != asset['sha256'] or len(payload) != asset['byteLength']:
        raise ValueError('Plot-style asset role, hash or length mismatch')
    if not asset['originalName'].lower().endswith('.ctb'):
        raise ValueError('Recad plot policy requires a color-dependent CTB, not an STB')
    table = acadctb._read_ctb(BytesIO(payload))
    unsupported, caps, joins = [], set(), set()
    cap_names = {0: 'butt', 1: 'square', 2: 'round'}
    join_names = {0: 'miter', 1: 'bevel', 2: 'round'}
    for aci in range(1, 256):
        style = table[aci]
        cap = ({0: 'butt', 1: 'round', 3: 'square'}.get(doc.header.get('$ENDCAPS', 0))
               if style.end_style == acadctb.END_STYLE_OBJECT and doc is not None else cap_names.get(style.end_style))
        join = ({0: 'miter', 1: 'round', 2: 'miter', 3: 'bevel'}.get(doc.header.get('$JOINSTYLE', 0))
                if style.join_style == acadctb.JOIN_STYLE_OBJECT and doc is not None else join_names.get(style.join_style))
        caps.add(cap); joins.add(join)
        if not (style.color == (0, 0, 0) and style.get_lineweight() == 0 and
                style.linetype == 31 and style.screen == 100 and
                cap and join and style.fill_style == 73):
            unsupported.append(aci)
    if unsupported:
        raise ValueError('CTB contains print overrides outside the Recad monochrome policy; ACI: ' +
                         ','.join(map(str, unsupported[:20])))
    if len(caps) != 1 or len(joins) != 1:
        raise ValueError('CTB assigns different line caps/joins by color; this mapping is not implemented')
    return {**policy, 'lineCap': caps.pop(), 'lineJoin': joins.pop(),
            'source': reference, 'sha256': asset['sha256'], 'verifiedStyles': 255}
