"""Index only the administrator-selected directory. No OS font search or downloads."""
from pathlib import Path
import json, sys
from fontTools.ttLib import TTFont, TTCollection

def index(root):
    root = Path(root).resolve(strict=True)
    entries, aliases = [], {}
    # Stable order; font family aliases refer to regular faces only.
    files = sorted(root.rglob('*'), key=lambda p: p.as_posix().encode('utf8'))
    for file in files:
        if file.suffix.lower() not in {'.ttf', '.otf', '.ttc', '.shx'}:
            continue
        if not file.resolve().is_relative_to(root) or file.is_symlink():
            raise ValueError('Font path escapes directory or is a link: ' + str(file))
        if file.suffix.lower() == '.shx':
            # SHX shape/BigFont kind and encoding require an explicit resource manifest.
            continue
        if not file.is_file() or not 0 < file.stat().st_size <= 64 * 1024 * 1024:
            raise ValueError('Font size outside 1..64 MiB: ' + str(file))
        collection = TTCollection(file, lazy=True) if file.suffix.lower() == '.ttc' else None
        fonts = collection.fonts if collection else [TTFont(file, lazy=True)]
        try:
            for face, font in enumerate(fonts):
                if 'fvar' in font:
                    raise ValueError('Use static fonts, not variable fonts: ' + str(file))
                regular = not (font['head'].macStyle & 3)
                name_ids = {4, 6} | ({1, 16} if regular else set())
                names = {rec.toUnicode().strip() for rec in font['name'].names if rec.nameID in name_ids}
                if not collection:
                    names |= {file.name, file.stem}
                names.discard('')
                names = sorted(names, key=lambda n: (n.casefold(), n))
                unique = []
                identity = (file.relative_to(root).as_posix(), face)
                for name in names:
                    key = name.lower()
                    if key in aliases:
                        if aliases[key] != identity:
                            raise ValueError('Ambiguous font alias (use explicit manifest): ' + name)
                        continue
                    aliases[key] = identity
                    unique.append(name)
                if not unique:
                    raise ValueError('Font has no usable names: ' + str(file))
                entries.append(dict(file=identity[0], names=unique, **({'faceIndex': face} if collection else {})))
                if len(entries) > 256:
                    raise ValueError('At most 256 project font faces are allowed')
        finally:
            if collection:
                collection.close()
            else:
                fonts[0].close()
    return dict(fonts=entries)

if __name__ == '__main__':
    print(json.dumps(index(sys.argv[1]), ensure_ascii=True))
