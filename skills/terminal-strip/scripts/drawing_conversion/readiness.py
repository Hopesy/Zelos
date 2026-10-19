"""Early conversion diagnostics, not delivery validation or recognition accuracy."""
from cad_diagnostics import parser_diagnostics


def conversion_readiness(record):
    blockers = []
    diagnostics = parser_diagnostics(record.get('parser_warnings', []), record.get('rendering', {}).get('converter'))
    blocking = [item for item in diagnostics if item['severity'] == 'blocking']
    if blocking:
        blockers.append({'code': 'parser-warnings', 'count': len(blocking),
                         'message': '原生解析有警告，需核对，当前不能通过项目交付校验'})
    if record.get('skipped_layouts'):
        blockers.append({'code': 'skipped-layouts', 'count': len(record['skipped_layouts']),
                         'message': '存在未渲染布局，当前转换页不能证明原图覆盖完整'})
    # A scanned PDF's no-native-text signal needs visual recognition; it is
    # not missing CAD geometry and must not block a valid raster original.
    is_cad = record.get('source_relative_path', '').lower().endswith(('.dwg', '.dxf'))
    pages = [page['page'] for page in record.get('pages', []) if is_cad and
             set(page.get('issues', [])) - {item['code'] for item in page.get('quality', {}).get('issues', []) if item.get('severity') in ('info', 'warning')}]
    if pages:
        blockers.append({'code': 'page-conversion-issues', 'pages': pages,
                         'message': '页面存在转换问题，需核对后处理'})
    return {'status': 'review_required' if blockers else 'conversion_available',
            'delivery_validated': False, 'blockers': blockers, 'parserDiagnostics': diagnostics}
