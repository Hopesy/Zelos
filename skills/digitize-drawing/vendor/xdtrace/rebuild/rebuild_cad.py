"""Rebuild fresh CAD from one inline MCDESIGN 2.0 JSON file."""
from pathlib import Path
import argparse,json,sys

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--input',type=Path,required=True)
    p.add_argument('--output',type=Path,required=True)
    p.add_argument('--engine-skill',type=Path,default=Path(__file__).resolve().parents[2]/'image-to-autocad')
    p.add_argument('--dxf-only',action='store_true',help='Explicit offline candidate mode; independent service verification is not run')
    p.add_argument('--plot',action='store_true',help='Generate PDF/PNG using explicit page printSettings')
    p.add_argument('--recad-url',help='Recad HTTP service URL (or XDTRACE_RECAD_URL)')
    a=p.parse_args();engine=a.engine_skill.resolve()
    if a.plot and a.dxf_only:p.error('--plot requires the independent CAD service')
    if not (engine/'scripts/mcdesign_exchange.py').is_file():p.error('Install the matching MCDESIGN image-to-autocad skill or provide --engine-skill')
    sys.path.insert(0,str(engine/'scripts'))
    from mcdesign_exchange import replay
    result=replay(a.input,a.output)
    if not a.dxf_only:
        from mcdesign_recad import cad_replay
        try:
            result=cad_replay(a.output,a.recad_url,plot=a.plot)
        except Exception:
            result=json.loads((a.output/'result.json').read_text(encoding='utf8'))
            print(json.dumps(result,ensure_ascii=False,indent=2))
            return 2
    print(json.dumps(result,ensure_ascii=False,indent=2))
    return 0 if result['topologyStatus']=='complete' else 2

if __name__=='__main__':raise SystemExit(main())
