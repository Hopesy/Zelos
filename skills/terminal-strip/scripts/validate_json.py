from __future__ import annotations

import argparse
from pathlib import Path

from terminal_common import ContractError, load_json


def validate_json(instance_path: Path, schema_path: Path, definition: str | None = None) -> list[str]:
    try:
        from jsonschema import Draft202012Validator
    except ImportError as exc:
        raise ContractError("缺少 jsonschema；请执行 python scripts/runtime.py setup，随后通过 runtime.py run 调用") from exc
    instance = load_json(instance_path.expanduser().resolve())
    schema = load_json(schema_path.expanduser().resolve())
    if definition:
        if definition not in schema.get("$defs", {}):
            raise ContractError(f"Schema 定义不存在: {definition}")
        schema = {
            "$schema": schema.get("$schema"),
            "$defs": schema["$defs"],
            "$ref": f"#/$defs/{definition}",
        }
    validator = Draft202012Validator(schema)
    errors = []
    for item in sorted(validator.iter_errors(instance), key=lambda error: list(error.path)):
        pointer = "/" + "/".join(str(part) for part in item.absolute_path)
        errors.append(f"{pointer}: {item.message}")
    return errors


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="按 Skill JSON Schema 校验一个 JSON 文件")
    parser.add_argument("instance", type=Path)
    parser.add_argument("--schema", type=Path, required=True)
    parser.add_argument("--definition", help="可选的 $defs 名称，例如 tileModelResponse")
    return parser


def main() -> int:
    args = build_parser().parse_args()
    try:
        errors = validate_json(args.instance, args.schema, args.definition)
    except ContractError as exc:
        raise SystemExit(str(exc)) from exc
    if errors:
        for error in errors:
            print(error)
        return 1
    print("VALID")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
