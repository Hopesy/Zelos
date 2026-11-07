"""Thin process boundary to the published document workers; no parsing policy."""
import json
import os
import subprocess
import sys
from pathlib import Path


def invoke(command, *arguments, timeout=300):
    root = Path(__file__).resolve().parents[2]
    result = subprocess.run([os.environ.get('ZELOS_SKILL_NODE', 'node'), str(root / 'document-engine.mjs'),
                             command, *map(str, arguments)], check=True, timeout=timeout,
                            capture_output=True, text=True, encoding='utf8')
    return json.loads(result.stdout) if result.stdout.strip() else None


def run(kind, value, output, timeout=300):
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    request = output / 'engine-request.json'
    request.write_text(json.dumps(value, ensure_ascii=False), encoding='utf8')
    try:
        invoke(kind, request, output, sys.executable, timeout=timeout)
        return json.loads((output / 'result.json').read_text(encoding='utf8'))
    except subprocess.CalledProcessError as error:
        raise RuntimeError('Document engine failed: ' + (error.stderr or str(error))[-12000:]) from error
    finally:
        request.unlink(missing_ok=True)
