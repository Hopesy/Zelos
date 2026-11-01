import argparse
import json
import sys
from pathlib import Path

from .pipeline import convert_directory


def main():
    parser=argparse.ArgumentParser(description='递归预检 CAD/PDF 图纸目录，不创建验收标准、不修改原图')
    parser.add_argument('source',type=Path)
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--cad-bridge',type=Path,help='使用现有 DWG MCP 的宿主适配入口')
    parser.add_argument('--max-side',type=int,default=5000)
    parser.add_argument('--source-map',type=Path)
    args=parser.parse_args()
    if not 1024 <= args.max_side <= 10000: parser.error('max-side 必须为 1024～10000')
    try:
        result=convert_directory(args.source,args.output,executable=args.cad_bridge,max_side=args.max_side,source_map=args.source_map)
    except Exception as exc:
        print(f'目录预检失败：{exc}',file=sys.stderr)
        return 2
    print(json.dumps(result['summary'],ensure_ascii=False))
    return 1 if result['status']=='completed_with_errors' else 0


if __name__=='__main__':
    raise SystemExit(main())
