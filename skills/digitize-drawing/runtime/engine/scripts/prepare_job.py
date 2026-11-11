"""Create a new task without overwriting an earlier reconstruction."""
from pathlib import Path
import argparse,datetime,hashlib,json,shutil,uuid,os,sys
if __name__ == '__main__':
    sys.path.insert(0, str(Path(__file__).resolve().parent))
from PIL import Image
from library_files import inspect_library

SKILL=Path(__file__).resolve().parents[1]
def prepare(image, job, library):
    source=Path(image).resolve()
    if not source.is_file():raise FileNotFoundError(source)
    default_job=source.parent/'image-to-autocad-runs'/f'{source.stem[:60]}-{datetime.datetime.now():%Y%m%d_%H%M%S}-{uuid.uuid4().hex[:8]}'
    job=Path(job or default_job).resolve();library=Path(library).resolve()
    if job.exists() and any(job.iterdir()):raise FileExistsError(f'Use a new task directory: {job}')
    if job.is_relative_to(library) or library.is_relative_to(job):raise ValueError('Task and external library directories must not contain each other')
    records=inspect_library(library)['files']
    # Keep one unambiguous offline candidate directory.  Do not create the
    # legacy plural `candidates/` placeholder because downstream collectors
    # may mistake it for an additional output set.
    for name in ['input','plans','candidate','cad','review','delivery']: (job/name).mkdir(parents=True,exist_ok=True)
    copied=job/'input/source'/source.name;copied.parent.mkdir();shutil.copy2(source,copied)
    snapshot=job/'input/symbol-library'
    for rel,record in records.items():
        dest=snapshot/rel;dest.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(library/rel,dest)
        if hashlib.sha256(dest.read_bytes()).hexdigest()!=record['sha256']:raise RuntimeError(f'Library changed while copying: {rel}')
    snapshot_index=job/'input/library_snapshot.json'
    snapshot_index.write_text(json.dumps({'source':str(library),'files':records},ensure_ascii=False,indent=2),encoding='utf8')
    with Image.open(source) as im:
        im=im.convert('RGBA');white=Image.new('RGBA',im.size,'white');white.alpha_composite(im);gray=white.convert('L');gray.save(job/'input/reference_gray.png');width,height=im.size
    config={'schema_version':2,'source_image':str(copied),'source_sha256':hashlib.sha256(source.read_bytes()).hexdigest(),'width':width,'height':height,'library':str(library),'coordinate_system':'pixel centers i+0.5; CAD=(x,height-y); 1 unit=1 pixel until calibrated','physical_scale_known':False,'cad_service_url':os.environ.get('XDTRACE_RECAD_URL','http://127.0.0.1:18472'),'layer_colors_aci':{'Sys_Symbol':5,'Sys_Connection':1,'Sys_SymbolAttribute':7,'Sys_Device':7},'lineweight_display':False}
    config.update(library=str(snapshot),library_source=str(library),library_snapshot_index=str(snapshot_index),library_snapshot_sha256=hashlib.sha256(snapshot_index.read_bytes()).hexdigest())
    config['execution']=json.loads((SKILL/'assets/execution_policy.json').read_text(encoding='utf8'))
    (job/'job.json').write_text(json.dumps(config,ensure_ascii=False,indent=2),encoding='utf8')
    return job/'job.json'

def main():
    p=argparse.ArgumentParser();p.add_argument('--image',type=Path,required=True);p.add_argument('--job',type=Path);p.add_argument('--library',type=Path,required=True,help='External library or XDTrace task snapshot; no bundled symbols');a=p.parse_args()
    print(prepare(a.image, a.job, a.library))
if __name__=='__main__':main()
