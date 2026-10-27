"""Skill command dispatcher. All CAD and recognition policy stays in this package."""
import json,os,sys,subprocess
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import runtime
request=runtime.read(sys.argv[1]);root=Path(request['root']).resolve();private=Path(request['private']).resolve()
os.chdir(root);args=request['args'];command=request['command'];config=runtime.configuration()
def path(name): return str(runtime.contained(root,name))
def run(tool,argv):
    output=runtime.execute(config,[tool,*argv],True)
    print(output.stdout,flush=True)
    if output.stderr:print(output.stderr,file=sys.stderr,flush=True)
    try:return json.loads(output.stdout.splitlines()[-1])
    except (ValueError,IndexError):return {'status':'completed','output':output.stdout[-12000:]}
if command in ('inspect','prepare','pipeline'):
    import host_operation
    host_operation.main({**request,'args':{'action':command,**args}})
    receipt=runtime.read(private/'result.json')
    result={'receipt':receipt,'value':{k:v for k,v in receipt.items() if k not in ('files','inputs')}}
elif command=='doctor':
    value=runtime.doctor(config)
    if not value['ready']:raise ValueError('Skill runtime preflight failed: '+json.dumps(value))
    result={'value':value}
elif command=='snapshot-library':result={'value':runtime.snapshot_library(config,path(args['output']))}
elif command=='stage-page':result={'value':runtime.stage_page(path(args['inputs']),args['page'],path(args['run']))}
elif command=='index':result={'value':runtime.index_result(path(args['source']),path(args['inputs']),[path(p) for p in args['outputs']],path(args['output']))}
elif command=='workflow':
    argv=['--job',path(args['job']),'--font-dir',config['fonts'],args['step']]
    for key in ('image','library','scan','plan','reviews'):
        if args.get(key):argv.extend(['--'+key,path(args[key])])
    if args['step']=='prepare' and not args.get('library'):argv.extend(['--library',config['library']])
    result={'value':run(Path(config['engine'])/'scripts/recognition_workflow.py',argv)}
elif command=='recognition-tools':
    argv=['--job',path(args['job']),args['step']]
    for key in ('query','symbol-type','manifest','variant'):
        if key in args:argv.extend(['--'+key,str(args[key])])
    for key in ('selections','output','exclude'):
        if key in args:argv.extend(['--'+key,path(args[key])])
    for key in ('box','display-size'):
        if key in args:argv.extend(['--'+key,*map(str,args[key])])
    if 'threshold' in args:argv.extend(['--threshold',str(args['threshold'])])
    if args['step']=='sheet':argv.extend(['--font-dir',config['fonts']])
    result={'value':run(Path(config['engine'])/'scripts/recognition_tools.py',argv)}
elif command=='verify':
    import verify_delivery
    source=Path(path(args['sourcePath']))
    # Host callers supply frozen source identity and view/operation receipts.
    result={'value':verify_delivery.verify({**args,'root':str(root),'sha256':args.get('sha256',runtime.sha(source)),
        'bytes':args.get('bytes',source.stat().st_size)})}
else:raise ValueError('Unknown skill command: '+command)
(private/'result.json').write_text(json.dumps(result,ensure_ascii=False),encoding='utf8')
