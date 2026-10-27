"""Build local unicode-ranged webfonts. Usage: python scripts/prepare-fonts.py PINGFANG_FOLDER
Requires fonttools[woff]. No network requests are made.
"""
import sys
import json
import shutil
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools import subset

source = Path(sys.argv[1]).resolve()
output = Path(__file__).resolve().parents[1] / "apps/web/public/fonts/pingfang"
output.mkdir(parents=True, exist_ok=True)
rules, manifest = [], []
ui_characters = set(range(0x20, 0x300))
for app_file in (output.parents[2] / "src").rglob("*"):
    if app_file.suffix in {".ts", ".vue", ".css"}:
        ui_characters.update(ord(c) for c in app_file.read_text(encoding="utf-8") if not c.isspace())
ui_characters.update(range(0x2000, 0x2070))
ui_characters.update(range(0x3000, 0x3040))
ui_characters.update(range(0xFF00, 0xFF60))
for label, weight in [("Regular", 400), ("Medium", 500), ("Semibold", 600)]:
    path = source / "woff2" / f"PingFangSC-{label}.woff2"
    original = TTFont(path)
    points = sorted(original.getBestCmap())
    full_name = f"pingfang-{weight}-complete.woff2"
    shutil.copyfile(path, output / full_name)
    rules.append(f'@font-face{{font-family:"Zelos PingFang";font-style:normal;font-weight:{weight};font-display:swap;src:url("/fonts/pingfang/{full_name}") format("woff2");}}')
    groups = {"ui": [code for code in points if code in ui_characters]}
    for block, codes in groups.items():
        font = TTFont(path)
        options = subset.Options()
        options.flavor = "woff2"
        options.hinting = False
        options.layout_features = []
        subsetter = subset.Subsetter(options=options)
        subsetter.populate(unicodes=codes)
        subsetter.subset(font)
        name = f"pingfang-{weight}-{block}.woff2"
        font.flavor = "woff2"
        font.save(output / name)
        ranges, start, end = [], codes[0], codes[0]
        for code in codes[1:]:
            if code == end + 1: end = code
            else:
                ranges.append(f"U+{start:X}-{end:X}" if start != end else f"U+{start:X}")
                start = end = code
        ranges.append(f"U+{start:X}-{end:X}" if start != end else f"U+{start:X}")
        rules.append(f'@font-face{{font-family:"Zelos PingFang";font-style:normal;font-weight:{weight};font-display:swap;src:url("/fonts/pingfang/{name}") format("woff2");unicode-range:{",".join(ranges)};}}')
        manifest.append({"file": name, "weight": weight, "characters": len(codes), "bytes": (output / name).stat().st_size})
    print(f"{label}: {len(points)} characters, {len(groups)} subsets", flush=True)
    original.close()
(output / "fonts.css").write_text("\n".join(rules) + "\n", encoding="utf-8")
(output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
shutil.copyfile(source / "LICENSE", output / "SOURCE-LICENSE.txt")
print(f"Generated {len(manifest)} local font files; {sum(f['bytes'] for f in manifest):,} bytes")
