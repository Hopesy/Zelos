"""Import verified RePDF MCP prepare artifacts into the canonical page workflow.

The MCP service performs parsing/export/rendering. This importer checks receipts,
copies their bytes and reuses the shared page manifest writer.
"""
from __future__ import annotations
import argparse
import shutil
import tempfile
from pathlib import Path
from PIL import Image
from prepare_pages import write_prepared_pages, sha256_file
from prepare_visual_assets import prepare_visual_assets
from terminal_common import absolute_path, ContractError, load_json, publish_prepared_directory, write_json, require_mapping, require_sequence


def successful_job(path, format, source_hash, operations):
    job = require_mapping(load_json(path), 'job')
    result = require_mapping(job.get('result'), 'job.result')
    if (job.get('status') != 'succeeded' or result.get('format') != format or
            result.get('sourceSha256') != source_hash or (result.get('request', {}).get('operation') or result.get('operation')) not in operations):
        raise ContractError('需要与输入身份一致的成功文档作业回执')
    return result


def import_pages(plan_path, output_dir):
    plan_path, output_dir = absolute_path(plan_path), absolute_path(output_dir)
    plan = require_mapping(load_json(plan_path), 'plan')
    source = absolute_path(plan_path.parent / plan['source'])
    if plan['kind'] not in ('pdf', 'cad'):
        raise ContractError('MCP 单页 PDF 准备支持 pdf/cad 原件')
    if not source.is_file() or sha256_file(source) != plan['sourceSha256']:
        raise ContractError('原件 SHA256 与准备计划不一致')
    pages = require_sequence(plan['pages'], 'pages')
    count = plan.get('pageCount')
    if type(count) is not int or not 1 <= count <= 1000 or len(pages) != count or any(type(item.get('page')) is not int for item in pages) or sorted(item['page'] for item in pages) != list(range(1, count+1)):
        raise ContractError('完整页/视图范围需要连续、唯一的页序')
    if output_dir.exists():
        raise ContractError('输出目录请选择新的工作目录，保留原有准备结果')
    verified = []
    for item in sorted(pages, key=lambda item: item['page']):
        page_pdf = absolute_path(plan_path.parent / item['pdf'])
        job_path = absolute_path(plan_path.parent / item['job'])
        page_hash = sha256_file(page_pdf)
        origin_path = absolute_path(plan_path.parent / item['sourceJob'])
        origin = successful_job(origin_path, 'XDTrace.RepdfResult' if plan['kind']=='pdf' else 'XDTrace.RecadResult',
            plan['sourceSha256'], ('export-pages', 'prepare') if plan['kind']=='pdf' else ('render',))
        origin_artifact = next((value for value in origin['artifacts'] if value['name']==item['sourceArtifact']), None)
        if not origin_artifact or origin_artifact['sha256'] != page_hash or origin_artifact['bytes'] != page_pdf.stat().st_size:
            raise ContractError('单页 PDF 与原件转换回执不一致')
        if plan['kind']=='pdf' and (origin.get('pages') != count or item['sourceArtifact'] != 'page-%03d.pdf' % item['page']):
            raise ContractError('原件转换回执与完整 PDF 页范围不一致')
        # Save structuredContent.data from pdf_job_status/wait as the receipt.
        result = successful_job(job_path, 'XDTrace.RepdfResult', page_hash, ('prepare',))
        if result.get('sourceSha256') != sha256_file(page_pdf) or result.get('pages') != 1:
            raise ContractError('每页输入必须是与回执 SHA256 一致的独立单页 PDF')
        if result['request'].get('region'):
            raise ContractError('页面准备使用完整单页范围')
        rendered = result.get('rendered', [])
        if len(rendered) != 1 or rendered[0]['page'] != 1:
            raise ContractError('prepare 回执需要恰好一张完整页图像')
        if not isinstance(rendered[0].get('dpi'), (int, float)) or rendered[0]['dpi'] <= 0:
            raise ContractError('prepare 回执需要有效渲染 DPI')
        artifacts = {}
        for artifact in result['artifacts']:
            name = artifact['name']
            if name in artifacts or Path(name).name != name or '/' in name or '\\' in name:
                raise ContractError('成果名称重复或包含路径')
            artifact_path = absolute_path(plan_path.parent / item['artifacts'][name])
            if artifact_path.stat().st_size != artifact['bytes'] or sha256_file(artifact_path) != artifact['sha256']:
                raise ContractError('MCP 成果大小或 SHA256 不一致：'+name)
            artifacts[name] = artifact_path
        image_path = artifacts[rendered[0]['artifact']]
        if 'page-001-evidence.json' not in artifacts or 'page-001.pdf' not in artifacts:
            raise ContractError('prepare 成果需要单页 PDF 和原生页面证据')
        evidence=load_json(artifacts['page-001-evidence.json'])
        if evidence.get('sourceSha256')!=result['sourceSha256'] or evidence.get('page')!=1 or evidence.get('version')!=1:
            raise ContractError('原生页面证据身份与 prepare 回执不一致')
        geometry = item.get('geometry')
        if geometry is not None:
            geometry = require_mapping(geometry, 'page.geometry')
            geometry_job = absolute_path(plan_path.parent / geometry['job'])
            geometry_result = successful_job(geometry_job, 'XDTrace.RepdfResult', page_hash, ('page-evidence',))
            geometry_file = absolute_path(plan_path.parent / geometry['artifact'])
            geometry_artifact = next((a for a in geometry_result['artifacts'] if a['name']=='page-001-evidence.json'), None)
            if (not geometry_artifact or geometry_file.stat().st_size != geometry_artifact['bytes'] or
                    sha256_file(geometry_file) != geometry_artifact['sha256']):
                raise ContractError('几何证据大小或 SHA256 与 page-evidence 回执不一致')
            geometry_value = load_json(geometry_file)
            if (geometry_value.get('sourceSha256') != page_hash or geometry_value.get('page') != 1 or
                    geometry_value.get('version') != 1 or geometry_value.get('geometryIncluded') is not True):
                raise ContractError('几何证据需要同一单页原件的完整 page-evidence 成果')
            geometry = (geometry_job, geometry_file, geometry_artifact)
        if sha256_file(image_path) != rendered[0]['pngSha256']:
            raise ContractError('页面图像摘要与渲染回执不一致')
        with Image.open(image_path) as image:
            if image.size != (rendered[0]['width'], rendered[0]['height']):
                raise ContractError('页面图像尺寸与渲染回执不一致')
        verified.append((item, page_pdf, job_path, origin_path, result, artifacts, image_path, geometry))
    output_dir.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix='.mcp-prepared-', dir=output_dir.parent))
    try:
        index = write_pages(plan, verified, staging)
        publish_prepared_directory(staging, output_dir)
        return output_dir / index.name
    finally:
        if staging.exists() and staging.parent == output_dir.parent and staging.name.startswith('.mcp-prepared-'):
            shutil.rmtree(staging)


def write_pages(plan, verified, output_dir):
    records = []
    for item, page_pdf, job_path, origin_path, result, artifacts, image_path, geometry in verified:
        directory = output_dir / ('page-%03d' % item['page'])
        directory.mkdir(parents=True)
        copied_pdf = directory / 'input.pdf'
        shutil.copyfile(page_pdf, copied_pdf)
        if sha256_file(copied_pdf) != result['sourceSha256']:
            raise ContractError('复制期间单页 PDF 发生变化')
        with Image.open(image_path) as image:
            manifest = write_prepared_pages(copied_pdf, directory, [image.convert('RGB')], result['rendered'][0]['dpi'], 1600,
                media_type='application/pdf', render={'backend':'repdf-mcp','dpi':result['rendered'][0]['dpi'],
                    'overview_max_side':1600,'poppler_path_used':False,'engine':result['engine']})
        receipts = directory / 'raw' / 'services'
        receipts.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(job_path, receipts / 'prepare-job.json')
        shutil.copyfile(origin_path, receipts / 'source-job.json')
        for name, artifact in artifacts.items():
            shutil.copyfile(artifact, receipts / name)
            if sha256_file(receipts / name) != next(a['sha256'] for a in result['artifacts'] if a['name']==name):
                raise ContractError('复制期间 MCP 成果发生变化：'+name)
        evidence_path = receipts / 'page-001-evidence.json'
        evidence_hash = next(a['sha256'] for a in result['artifacts'] if a['name']=='page-001-evidence.json')
        if geometry:
            geometry_job, geometry_file, geometry_artifact = geometry
            geometry_dir = receipts / 'geometry'
            geometry_dir.mkdir()
            shutil.copyfile(geometry_job, geometry_dir / 'job.json')
            evidence_path = geometry_dir / 'page-001-evidence.json'
            shutil.copyfile(geometry_file, evidence_path)
            evidence_hash = geometry_artifact['sha256']
            if sha256_file(evidence_path) != evidence_hash:
                raise ContractError('复制期间 MCP 几何证据发生变化')
        page_manifest = load_json(manifest)
        page_manifest['native_evidence'] = {
            'source_pdf': 'input.pdf',
            'pages': [{'page': 1, 'path': evidence_path.relative_to(directory).as_posix(),
                'sha256': evidence_hash}],
        }
        write_json(manifest, page_manifest)
        prepare_visual_assets(copied_pdf, directory, evidence_files=[receipts/'page-001-evidence.json'])
        records.append({'page':item['page'],'inputSha256':result['sourceSha256'],
            'input':str(copied_pdf.relative_to(output_dir)).replace('\\','/'),
            'manifest':str(manifest.relative_to(output_dir)).replace('\\','/'),
            'views':str((directory/'views.json').relative_to(output_dir)).replace('\\','/'),
            'nativeText':str((directory/'native-text.json').relative_to(output_dir)).replace('\\','/'),
            'nativeEvidence':evidence_path.relative_to(output_dir).as_posix()})
    index = output_dir / 'prepared-project.json'
    write_json(index, {'schemaVersion':'xdterminal.prepared-project.v1','sourceId':'sha256:'+plan['sourceSha256'],'scope':{'kind':plan['kind'],'pageCount':len(records)},'pages':records})
    return index


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description='校验 MCP prepare 回执并复用标准逐页准备流程')
    parser.add_argument('--plan', type=Path, required=True)
    parser.add_argument('--output-dir', type=Path, required=True)
    args=parser.parse_args()
    print(import_pages(args.plan,args.output_dir))
