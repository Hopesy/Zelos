"""Export and replay one inline MCDESIGN 2.0 CadDrawingRecognitionResult JSON."""
from __future__ import annotations
import argparse,base64,copy,hashlib,json,mimetypes,sys
from pathlib import Path
import ezdxf
from mcdesign_validate import validate,CAPABILITIES
from mcdesign_geometry import encode_document,build_document,compare_documents
from mcdesign_topology import analyze
from cad_fonts import style_font_descriptor

PROFILE='SGCC-CircuitGraphic-20260527-Ch7+McDesign-2D-2.0-draft'

def read(path):
    path=Path(path)
    if path.stat().st_size>512*1024*1024:raise ValueError('JSON exceeds 512 MiB')
    def reject(v):raise ValueError('Nonfinite JSON '+v)
    return json.loads(path.read_text(encoding='utf-8-sig'),parse_constant=reject)
def write(path,value):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(value,ensure_ascii=False,indent=2,allow_nan=False)+'\n',encoding='utf8')
def sha(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def asset_record(path,asset_id,role,media_type=None):
    path=Path(path);payload=path.read_bytes()
    return {'assetId':asset_id,'mediaType':media_type or mimetypes.guess_type(path)[0] or 'application/octet-stream','originalName':path.name,'encoding':'base64','content':base64.b64encode(payload).decode('ascii'),'sha256':hashlib.sha256(payload).hexdigest(),'byteLength':len(payload),'role':role}

def validate_or_raise(data):
    report=validate(data)
    if not report['canGenerateConversionPlan']:raise ValueError('Invalid MCDESIGN package: '+json.dumps(report,ensure_ascii=False))
    if data.get('packageType')!='CadDrawingRecognitionResult' or data.get('schemaVersion')!='2.0':raise ValueError('Expected MCDESIGN CadDrawingRecognitionResult 2.0')
    if data.get('packaging')!='Inline':raise ValueError('This single-file workflow requires packaging=Inline')
    # The general MCDESIGN schema also permits public-library references. This
    # production/replay workflow promises a self-contained file and is stricter.
    for obj in data.get('objects',[]):
        if obj.get('symbolBindingMode')=='Library':
            raise ValueError('Self-contained exchange requires Embedded or Unmatched: '+obj['objectId'])
    for asset in data.get('assets',[]):
        if asset.get('encoding')=='external':
            raise ValueError('Self-contained exchange requires inline assets: '+asset['assetId'])
    unresolved=[issue for issue in report.get('nonBlockingIssues',[]) if issue['code'] in ('LibraryMatchPending','EndpointPinPending','ExternalAssetNotLoaded')]
    if unresolved:raise ValueError('Unresolved reconstruction dependency: '+json.dumps(unresolved,ensure_ascii=False))
    # Keep adapter limits in the shared producer/consumer, not in one launcher.
    for layer in data.get('resources',{}).get('layers',[]):
        if 'opacity' in layer.get('style',{}):
            raise ValueError('Layer opacity inheritance is not implemented by this reference adapter')
    variants={v['variantKey']:v for s in data.get('embeddedSymbolReference',{}).get('symbols',[]) for v in s['variants']}
    for obj in data['objects']:
        if variants.get(obj.get('matchedVariantKey'),{}).get('internalConnections'):
            raise ValueError('Definition-level internalConnections requires an agreed mapping/override rule; provide reviewed instance terminal groups for this reference adapter')
    review=embedded_connection_review(data)
    if review is not None:
        from mcdesign_connections import verify_review
        report['connectionSymbolReview']=verify_review(data,review)
    return report


def embedded_connection_review(data):
    ref=data.get('provenance',{}).get('connectionSymbolReviewAssetRef')
    if not ref:return None
    asset=next(a for a in data['assets'] if a['assetId']==ref)
    content=base64.b64decode(asset['content'],validate=True) if asset['encoding']=='base64' else asset['content'].encode('utf8')
    return json.loads(content.decode('utf-8-sig'))

def required_capabilities(data):
    trial=copy.deepcopy(data);trial['requiredCapabilities']=sorted(CAPABILITIES)
    report=validate(trial)
    if not report['canGenerateConversionPlan']:raise ValueError('Invalid export: '+json.dumps(report,ensure_ascii=False))
    return report['usedCapabilities']

def export(dxf,semantics,output,asset_files=None):
    output=Path(output)
    if output.exists():raise FileExistsError(output)
    data=copy.deepcopy(semantics)
    if data.get('packageType')!='CadDrawingRecognitionResult' or data.get('schemaVersion')!='2.0':raise ValueError('Recognition plan must use the MCDESIGN 2.0 object/wire/text model')
    if len(data['pages'])!=1:raise ValueError('One DXF model-space page is supported per export')
    doc=ezdxf.readfile(dxf);encoded=encode_document(doc,data['pages'][0]['pageId'])
    # The native database stores font filenames, while byte assets belong to the
    # exchange package. Retain only associations matching the exported filename.
    declared_styles={s['name']:s for s in data.get('resources',{}).get('textStyles',[])}
    for style in encoded['resources']['textStyles']:
        declared=declared_styles.get(style['name'],{})
        for filename,reference in [('fontFileName','fontAssetRef'),('bigFontFileName','bigFontAssetRef')]:
            if reference in declared:
                if style.get(filename,'').casefold()!=declared.get(filename,'').casefold():raise ValueError('Declared font asset does not match native style '+style['name'])
                style[reference]=declared[reference]
    # Geometry is authoritative from final CAD. Semantics references use g-<handle>.
    data.update(encoded);data.update(packaging='Inline',graphicElementProfile=PROFILE)
    data.setdefault('assets',[])
    for item in asset_files or []:data['assets'].append(asset_record(item['path'],item['assetId'],item['role'],item.get('mediaType')))
    font_assets={a['assetId']:a for a in data['assets']}
    for style in data['resources']['textStyles']:style.update(style_font_descriptor(style,font_assets))
    data['requiredCapabilities']=required_capabilities(data)
    validation=validate_or_raise(data)
    rebuilt,mapping=build_document(data)
    # Independent typed export ensures every input model entity is represented.
    # Representation changes (solid -> polygon hatch, sheared block) are explicit.
    # Legacy candidates acquire the derived identity fields on replay. Existing
    # properties must still agree exactly with the supplied semantic objects.
    geometry=compare_documents(doc,rebuilt,entity_map=mapping,allow_metadata_addition=True)
    if not geometry['passed']:raise ValueError('Export/replay lost source geometry or properties: '+json.dumps(geometry,ensure_ascii=False))
    topology=analyze(data,rebuilt,mapping)
    data.setdefault('completeness',{})['connections']='Complete' if topology['status']=='complete' else 'Partial'
    data['completeness']['nativeVerification']='NotEvaluated'
    write(output,data)
    write(output.with_suffix('.validation.json'),{'formatValidation':validation,'geometry':geometry,'topology':topology,'nativeVerification':'not_run','sourceDxfSha256':sha(dxf),'jsonSha256':sha(output)})
    return {'output':str(output),'sha256':sha(output),'modelElements':len(data['graphicElements']),'topologyStatus':topology['status']}

def replay(source,output):
    source=Path(source).resolve();output=Path(output).resolve()
    if output.exists():raise FileExistsError('Choose a new output directory: '+str(output))
    data=read(source);validation=validate_or_raise(data)
    # Fail before creating an output database when a required capability is unsupported.
    doc,mapping=build_document(data);output.mkdir(parents=True)
    try:
        candidate=output/'rebuilt.dxf';doc.saveas(candidate);reloaded=ezdxf.readfile(candidate)
        check=compare_documents(doc,reloaded)
        if not check['passed']:raise ValueError('Saved DXF readback differs')
        topology=analyze(data,reloaded,mapping)
        write(output/'entity-map.json',mapping);write(output/'format-validation.json',validation)
        write(output/'offline-geometry.json',check);write(output/'topology.json',topology)
        if 'connectionSymbolReview' in validation:
            write(output/'connection-symbol-check.json',validation['connectionSymbolReview'])
        # The one JSON is the sole reconstruction input, copied for reproducibility.
        (output/'source.mcdesign.json').write_bytes(source.read_bytes())
        result={'status':'candidate_ready','inputFormat':'CadDrawingRecognitionResult','inputSchemaVersion':'2.0','inputSha256':sha(source),'inputFile':str(source),'topologyStatus':topology['status'],'cadReadback':'not_run','cadPlot':'not_run','gui':'not_run','mcdesignRuntimeImport':'not_run','artifacts':{'dxf':'rebuilt.dxf','source':'source.mcdesign.json','entityMap':'entity-map.json','topology':'topology.json'},'checks':{'schemaReferencesAssets':'pass','offlineDxfReadback':'pass','wireGeometry':'pass' if all(x['passed'] for x in topology['wireGeometryChecks']) else 'fail'},'unresolved':topology['issues']}
        write(output/'result.json',result);return result
    except Exception as exc:
        write(output/'result.json',{'status':'incomplete','error':str(exc),'cadReadback':'not_run','mcdesignRuntimeImport':'not_run'})
        raise

def main():
    p=argparse.ArgumentParser(description=__doc__);sub=p.add_subparsers(dest='command',required=True)
    v=sub.add_parser('validate');v.add_argument('--input',type=Path,required=True);v.add_argument('--report',type=Path)
    e=sub.add_parser('export');e.add_argument('--dxf',type=Path,required=True);e.add_argument('--semantics',type=Path,required=True);e.add_argument('--assets',type=Path);e.add_argument('--output',type=Path,required=True)
    r=sub.add_parser('replay');r.add_argument('--input',type=Path,required=True);r.add_argument('--output',type=Path,required=True)
    a=p.parse_args()
    if a.command=='validate':
        result=validate(read(a.input))
        if a.report:write(a.report,result)
        print(json.dumps(result,ensure_ascii=False,indent=2));return 0 if result['canGenerateConversionPlan'] else 2
    if a.command=='export':result=export(a.dxf,read(a.semantics),a.output,read(a.assets) if a.assets else None)
    else:result=replay(a.input,a.output)
    print(json.dumps(result,ensure_ascii=False,indent=2))
    return 0 if result['topologyStatus']=='complete' else 2
if __name__=='__main__':raise SystemExit(main())
