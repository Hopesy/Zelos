"""Read installed WorkBuddy presentation assets without changing the application."""
import hashlib
import json
import pathlib
import re
import struct
import tinycss2

ROOT = pathlib.Path(__file__).resolve().parents[1]
ASAR = pathlib.Path(r"C:\Program Files\WorkBuddy\resources\app.asar")
JS = "/renderer/assets/lib-chat-ui-D8Ji0f8n.js"
archive = ASAR.open("rb")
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


def read(path):
    item = entries[path]
    archive.seek(base + int(item["offset"]))
    return archive.read(item["size"]).decode("utf8")


source = read(JS)
markers = [
    "WorkspacePicker = () =>",
    'store.api.setCwd(opt.value)',
    'workspaceProvider.onCreateWorkspace &&',
    'workspaceProvider.onOpenLocalFolder &&',
    'function InputFooter({ className })',
    'toolbarConfig?.footerOrder === "permission-before-workspace"',
    'function PermissionSetting(',
    'PermissionModeSelector = ({ config, compact = false })',
    'confirmDisabled: !confirmChecked || confirming',
]
references = []
for marker in markers:
    offset = source.find(marker)
    if offset >= 0:
        references.append({"marker": marker, "source": JS,
                           "line": source[:offset].count("\n") + 1})

labels = []
for match in re.finditer(r'"((?:chatInput\.(?:workspacePicker|permission)|permissionMode)\.[^"]+)":\s*("(?:[^"\\]|\\.)*")', source):
    value = json.loads(match.group(2))
    if not re.search(r"[\u4e00-\u9fff]", value):
        continue
    if any(item["key"] == match.group(1) for item in labels):
        continue
    labels.append({"key": match.group(1), "value": value, "source": JS,
                   "line": source[:match.start()].count("\n") + 1})

rules, sources = [], []


def parse(nodes, path, context=()):
    for node in nodes:
        if node.type == "at-rule" and node.content is not None:
            if node.lower_at_keyword in ("media", "supports", "layer", "container"):
                heading = "@" + node.lower_at_keyword + " " + tinycss2.serialize(node.prelude).strip()
                parse(tinycss2.parse_rule_list(node.content, skip_whitespace=True, skip_comments=True),
                      path, context + (heading,))
        elif node.type == "qualified-rule":
            selector = tinycss2.serialize(node.prelude).strip()
            if not any(term in selector for term in ("input-footer", "workspace-picker", "permission-setting", "1npjx")):
                continue
            rules.append({"selector": selector,
                          "declarations": tinycss2.serialize(node.content).strip(),
                          "source": path, "line": node.source_line, "context": list(context)})


for path, item in entries.items():
    if not path.startswith("/renderer/assets/") or not path.endswith(".css") or item.get("unpacked"):
        continue
    content = read(path)
    if not any(term in content for term in ("input-footer", "workspace-picker", "permission-setting", "1npjx")):
        continue
    sources.append({"path": path, "sha256": hashlib.sha256(content.encode()).hexdigest()})
    parse(tinycss2.parse_stylesheet(content, skip_whitespace=True, skip_comments=True), path)

report = {
    "date": "2026-09-27", "version": json.loads(read("/package.json"))["version"],
    "evidenceKind": "installed-assets-not-live-ui",
    "liveObservation": "Blocked: Computer Use native pipe unavailable after retries and kernel reset.",
    "historicalScreenshot": "screenshots/01-home-code.png (2026-09-26)",
    "scriptSource": {"path": JS, "sha256": hashlib.sha256(source.encode()).hexdigest()},
    "references": references, "labels": labels, "styleSources": sources, "rules": rules,
}
output = ROOT / "evidence" / "composer-recheck.json"
output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
token_specs = [
    ("composer.footer.height", ".wb-input-footer", "height"),
    ("composer.footer.gap", ".cr-input-footer", "gap"),
    ("composer.footer.padding", ".cr-input-footer", "padding"),
    ("composer.footer.control.height", ".cr-input-footer-item", "height"),
    ("composer.footer.control.padding", ".cr-input-footer-item", "padding"),
    ("composer.footer.control.gap", ".cr-input-footer-item", "gap"),
    ("composer.footer.label.fontSize", ".cr-input-footer-item__label", "font-size"),
    ("composer.footer.label.lineHeight", ".cr-input-footer-item__label", "line-height"),
    ("composer.footer.label.maxWidth", ".cr-input-footer-item__label", "max-width"),
    ("composer.workspace.menu.width", ".cr-workspace-picker-popover", "width"),
    ("composer.workspace.menu.maxHeight", ".cr-workspace-picker-popover", "max-height"),
    ("composer.workspace.menu.radius", ".cr-workspace-picker-popover", "border-radius"),
    ("composer.workspace.menu.animation", ".cr-workspace-picker-popover", "animation"),
    ("composer.workspace.item.padding", ".cr-workspace-picker-popover__item", "padding"),
    ("composer.workspace.item.radius", ".cr-workspace-picker-popover__item", "border-radius"),
    ("composer.workspace.item.gap", ".cr-workspace-picker-popover__item", "gap"),
    ("composer.workspace.item.iconSize", ".cr-workspace-picker-popover__item-icon", "width"),
    ("composer.permission.menu.minWidth", ".cr-permission-setting-popover", "min-width"),
    ("composer.permission.menu.radius", ".cr-permission-setting-popover", "border-radius"),
    ("composer.permission.menu.animation", ".cr-permission-setting-popover", "animation"),
]
tokens = {}
for name, selector, prop in token_specs:
    rule = next(item for item in rules if item["selector"] == selector and not item["context"])
    declaration = next(item for item in tinycss2.parse_declaration_list(rule["declarations"])
                       if item.type == "declaration" and item.name == prop)
    tokens[name] = {"value": tinycss2.serialize(declaration.value).strip(),
                    "evidence": {"kind": "installed-css", "selector": selector,
                                 "property": prop, "source": rule["source"], "line": rule["line"]}}
token_file = ROOT.parent / "web/design-tokens/workbuddy.composer.tokens.json"
token_file.write_text(json.dumps({"meta": {"product": "WorkBuddy", "version": report["version"],
                                          "date": report["date"], "liveVerified": False,
                                          "note": "Installed component declarations; not computed styles or runtime bindings."},
                                  "tokens": tokens}, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
archive.close()
print(json.dumps({"version": report["version"], "references": len(references),
                  "labels": len(labels), "rules": len(rules), "tokens": len(tokens), "output": str(output)}))
