"""Run existing Skill scripts with a portable sibling-import path.

On Windows a pinned Skill cache can exceed MAX_PATH. The caller supplies the
extended absolute path to this entry; retain it for all sibling imports.
"""
from pathlib import Path
import runpy
import sys

root = Path(__file__).resolve().parent
if len(sys.argv) < 2 or Path(sys.argv[1]).name != sys.argv[1] or not sys.argv[1].endswith(".py") or sys.argv[1] == "run.py":
    raise SystemExit("用法：python <skill>/scripts/run.py <脚本.py> [参数]")
target = root / sys.argv[1]
if not target.is_file():
    raise SystemExit("Skill 脚本不存在：" + sys.argv[1])
sys.path.insert(0, str(root))
sys.argv = [str(target), *sys.argv[2:]]
runpy.run_path(str(target), run_name="__main__")
