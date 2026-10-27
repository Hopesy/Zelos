"""Maintainer-only reproducible font restoration; never called by the service.

Run with the exact fontTools version recorded in assets/fonts/sources.json.
Downloads pinned releases, verifies source and output hashes before writing.
"""
from pathlib import Path
import hashlib, io, json, tarfile, urllib.request
import fontTools
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

root=Path(__file__).resolve().parents[1]/'assets/fonts'
sources=json.loads((root/'sources.json').read_text('utf8'))
downloads={}
def sha(data):return hashlib.sha256(data).hexdigest()
for entry in sources['files']:
    name=entry['file']
    if Path(name).name != name:
        raise ValueError('Expected a simple font package filename')
    if (root/name).exists() and sha((root/name).read_bytes())==entry['sha256']:
        print('verified',name);continue
    url=entry['url']
    if url not in downloads:
        downloads[url]=urllib.request.urlopen(url,timeout=180).read()
    data=downloads[url]
    transformation=entry.get('transformation')
    if transformation:
        if fontTools.__version__ != transformation['version']:
            raise ValueError('Rebuild requires fontTools '+transformation['version'])
        if sha(data) != transformation['sourceSha256']:
            raise ValueError('Source font hash mismatch: '+name)
        font=TTFont(io.BytesIO(data),recalcTimestamp=False)
        instantiateVariableFont(font,transformation['axis'],inplace=True,updateFontNames=True)
        font['glyf'].padding=transformation['glyfPadding']
        output=io.BytesIO();font.save(output);font.close();data=output.getvalue()
    elif url.endswith('.tar.gz'):
        archive=tarfile.open(fileobj=io.BytesIO(data),mode='r:gz')
        basename='LICENSE' if name=='Liberation-LICENSE.txt' else name
        matches=[item for item in archive.getmembers() if item.isfile() and Path(item.name).name==basename]
        if len(matches)!=1:raise ValueError('Ambiguous archive member: '+name)
        data=archive.extractfile(matches[0]).read()
    if len(data)!=entry['bytes'] or sha(data)!=entry['sha256']:
        raise ValueError('Restored font hash mismatch: '+name)
    (root/name).write_bytes(data)
    print('restored',name)
