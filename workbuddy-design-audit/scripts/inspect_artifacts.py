"""Read presentation assets in installed WorkBuddy; never read account or task data."""
import json
import pathlib
import re
import struct
import sys

asar = pathlib.Path(r"C:\Program Files\WorkBuddy\resources\app.asar")
with asar.open("rb") as archive:
    header = struct.unpack("<4I", archive.read(16))
    tree = json.loads(archive.read(header[3]))
    base = 8 + header[1]
    entries = {}

    def walk(node, prefix=""):
        for name, item in node.get("files", {}).items():
            path = prefix + "/" + name
            if "files" in item:
                walk(item, path)
            else:
                entries[path] = item

    walk(tree)
    if len(sys.argv) > 1 and sys.argv[1] == '--slice':
        item = entries[sys.argv[2]]
        archive.seek(base + int(item['offset']))
        lines = archive.read(item['size']).decode('utf8').splitlines()
        first, last = int(sys.argv[3]), int(sys.argv[4])
        output = '\n'.join(f'{n+1}: {lines[n]}' for n in range(first-1, min(last, len(lines))))
        pathlib.Path(sys.argv[5]).write_text(output + '\n', encoding='utf8')
        print(json.dumps({'file': sys.argv[2], 'first': first, 'last': last, 'output': sys.argv[5]}))
        sys.exit(0)
    query = re.compile(sys.argv[1] if len(sys.argv) > 1 else r'Artifact tabs|autoOpenArtifact|autoOpen.*[Aa]rtifact|收起右栏')
    hits = []
    for path, item in entries.items():
        if not path.startswith('/renderer/assets/') or not path.endswith(('.js', '.css')) or item.get('unpacked'):
            continue
        archive.seek(base + int(item['offset']))
        content = archive.read(item['size']).decode('utf8')
        for match in list(query.finditer(content))[:20]:
            hits.append({'file': path, 'line': content[:match.start()].count('\n') + 1,
                         'match': match.group(), 'context': content[max(0, match.start()-240):match.end()+500]})
    if len(sys.argv) > 2:
        pathlib.Path(sys.argv[2]).write_text(json.dumps(hits, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
        print(json.dumps({'hits': len(hits), 'output': sys.argv[2]}))
    else:
        print(json.dumps(hits, ensure_ascii=True, indent=2))
