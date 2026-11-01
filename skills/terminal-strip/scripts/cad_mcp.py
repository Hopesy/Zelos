"""Use the host's Pi MCP adapter for both conversion and independent evidence."""
import json
import os
from pathlib import Path
import shutil
import subprocess


def bridge_command(explicit=None):
    bridge = Path(explicit or os.getenv('ZELOS_CAD_MCP_BRIDGE', '/opt/zelos/cad-mcp.mjs'))
    node = os.getenv('ZELOS_CAD_MCP_NODE') or shutil.which('node')
    if not bridge.is_file() or not node:
        raise RuntimeError('CAD MCP 环境尚未准备，请使用桌面版或配置 ZELOS_CAD_MCP_BRIDGE 与 Node。')
    return [node, str(bridge.resolve())]


def read_cad(source, output=None, max_side=4096, bridge=None):
    request = {'source': str(Path(source).resolve()), 'maxSide': max_side}
    if output is not None:
        request['output'] = str(Path(output).resolve())
    result = request_cad(request, bridge)
    if result.get('schemaVersion') != 'zelos.cad-mcp.v1':
        raise RuntimeError('CAD MCP 结果版本无效')
    return result


def request_cad(request, bridge=None):
    child = subprocess.Popen(bridge_command(bridge), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, text=True, encoding='utf-8',
                             creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
    try:
        stdout, stderr = child.communicate(json.dumps(request), timeout=190)
        if child.returncode:
            raise RuntimeError('CAD MCP 处理失败：' + stderr[-4000:])
        result = json.loads(stdout)
        return result
    finally:
        if child.poll() is None:
            if os.name == 'nt':
                subprocess.run(['taskkill', '/PID', str(child.pid), '/T', '/F'], capture_output=True,
                               creationflags=subprocess.CREATE_NO_WINDOW, timeout=15)
            else:
                child.terminate()
            try:
                child.communicate(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.communicate()
