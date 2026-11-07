"""Adapter integration and delivery rejection tests using synthetic page fixtures."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]


def module(name):
    runtime = Path(os.environ.get('ZELOS_DIGITIZE_TEST_RUNTIME', ROOT / 'skills/digitize-drawing/runtime'))
    spec = importlib.util.spec_from_file_location(name, runtime / 'scripts' / (name + '.py'))
    result = importlib.util.module_from_spec(spec); spec.loader.exec_module(result)
    return result


runtime, verifier = module('runtime'), module('verify_delivery')


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding='utf-8')


class DeliveryTests(unittest.TestCase):
    def setUp(self):
        import pymupdf
        from mcdesign_geometry import build_document
        self.temp = tempfile.TemporaryDirectory(prefix='zelos-digitize-test-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.source = self.root / 'original.pdf'
        with pymupdf.open() as pdf:
            for offset in (20, 40):
                page = pdf.new_page(width=100, height=100)
                page.draw_line((10, offset), (90, offset))
            pdf.save(self.source)
        sha = verifier.sha
        source_hash = sha(self.source)
        self.folder = self.root / 'deliverables'
        units, viewed = [], []
        with pymupdf.open(self.source) as pdf:
            for i, page in enumerate(pdf, 1):
                folder = self.folder / f'pages/{i}'
                (folder / 'visual').mkdir(parents=True)
                source_image = folder / 'source.png'
                page.get_pixmap(dpi=300, colorspace=pymupdf.csGRAY, alpha=False).save(source_image)
                image_hash = sha(source_image)
                write(folder / 'conversion.json', {'sourceSha256': source_hash, 'pngSha256': image_hash})
                write(folder / 'pdf-input.json', {'pdfSha256': source_hash, 'pngSha256': image_hash, 'page': i, 'pages': 2})
                with pymupdf.open() as printed:
                    printed.insert_pdf(pdf, from_page=i-1, to_page=i-1); printed.save(folder / 'cad-print.pdf')
                exchange = dict(schemaVersion='2.0', packageType='CadDrawingRecognitionResult', packaging='Inline', requiredCapabilities=[],
                    graphicElementProfile='SGCC-CircuitGraphic-20260527-Ch7+McDesign-2D-2.0-draft',
                    source={'fileName':'source.png','fileHash':image_hash}, coordinateSystem={'unit':'mm','axis':{'x':'right','y':'up'}},
                    pages=[{'pageId':'P1','pageName':'Page 1'}], objects=[],wires=[],texts=[],issues=[],
                    graphicElements=[{'elementId':'line','pageId':'P1','elementType':'Line','startPoint':{'x':10,'y':80},'endPoint':{'x':90,'y':80}}])
                write(folder / 'drawing.mcdesign.json', exchange)
                drawing, _ = build_document(exchange); drawing.saveas(folder / 'rebuilt.dxf')
                dxf_hash, json_hash = sha(folder / 'rebuilt.dxf'), sha(folder / 'drawing.mcdesign.json')
                write(folder / 'verification.json', dict(cadVerified=True, handoffVerified=True, visualEvidenceReady=True,
                    fontVerified=True, dxfSha256=dxf_hash, handoffSha256=json_hash))
                write(folder / 'handoff-check.json', dict(status='passed', sha256=json_hash, sourceDxfSha256=dxf_hash,
                    dataReplayPassed=True, geometryPassed=True, topologyReproduced=True, connectionSymbolsReviewed=True))
                images = {}
                for name in ('source-aligned', 'cad-aligned', 'difference', 'source-0-0', 'cad-0-0'):
                    file = folder / f'visual/{name}.png'; file.write_bytes(source_image.read_bytes())
                    images[f'visual/{name}.png'] = sha(file); viewed.append(sha(file))
                write(folder / 'visual-evidence.json', dict(format='XDTrace.VisualEvidence', sourceSha256=image_hash,
                    dxfSha256=dxf_hash, pdfSha256=sha(folder / 'cad-print.pdf'), fontPassed=True, grossGeometryPassed=True,
                    regions=[dict(id='0-0', source='visual/source-0-0.png', cad='visual/cad-0-0.png', sourceScale=1, sourceBounds=[0,0,417,417])], files=images))
                write(folder / 'acceptance.json', dict(status='passed', dxfSha256=dxf_hash, summary='Synthetic fixture acceptance decision', checkedRegions=['0-0'], issues=[]))
                units.append(dict(page=i, input=f'pages/{i}/source.png', sha256=image_hash, conversion=f'pages/{i}/conversion.json', output=f'pages/{i}'))
        self.index = dict(format=verifier.CONTRACT, sourceSha256=source_hash, sourceBytes=self.source.stat().st_size, kind='pdf', pageCount=2, units=units)
        self.save_index()
        self.request = dict(root=str(self.root), sourcePath='original.pdf', directory='deliverables', sha256=source_hash, bytes=self.source.stat().st_size, visualImageHashes=viewed)
        self.bind_receipts()

    def bind_receipts(self):
        receipts=[]
        for unit in self.index['units']:
            folder=self.folder/unit['output']
            all_files={p.relative_to(self.root).as_posix():verifier.sha(p) for p in folder.rglob('*') if p.is_file() and p.name!='acceptance.json'}
            receipts.append(dict(action='prepare',sourceSha256=self.index['sourceSha256'],files={k:v for k,v in all_files.items() if k.endswith(('conversion.json','pdf-input.json','source.png'))},jobs=[]))
            receipts.append(dict(action='pipeline',sourceSha256=unit['sha256'],files={k:v for k,v in all_files.items() if not k.endswith(('conversion.json','pdf-input.json','source.png'))},jobs=[{'id':'test-harness-only'}]))
        self.request['hostReceipts']=receipts

    def save_index(self):
        write(self.folder / 'digitization-result.json', self.index)

    def check(self):
        return verifier.verify(self.request)

    def test_exact_pages_and_host_view_receipts(self):
        result = self.check()
        self.assertTrue(result['delivery_valid'], result['errors'])
        self.assertEqual(result['scope']['pageCount'], 2)
        self.assertFalse(result['recognition_accuracy_verified'])
        self.request['visualImageHashes'] = []
        self.assertIn('Host image-view', self.check()['errors'][0])

    def test_missing_and_reused_pages_rejected(self):
        self.index['units'].pop(); self.save_index()
        self.assertIn('Missing', self.check()['errors'][0])

    def test_forged_page_receipts_do_not_hide_wrong_pixels(self):
        import shutil
        shutil.copyfile(self.folder / 'pages/1/source.png', self.folder / 'pages/2/source.png')
        digest = verifier.sha(self.folder / 'pages/2/source.png')
        self.index['units'][1]['sha256'] = digest; self.save_index()
        for name in ('conversion.json', 'pdf-input.json'):
            file = self.folder / 'pages/2' / name
            data = verifier.read(file); data['pngSha256'] = digest; write(file, data)
        self.assertRegex(self.check()['errors'][0], 'host|Host')

    def test_changed_cad_and_stale_acceptance_rejected(self):
        file = self.folder / 'pages/1/acceptance.json'
        value = verifier.read(file); value['dxfSha256'] = 'f' * 64; write(file, value)
        self.assertIn('stale', self.check()['errors'][0])
        (self.folder / 'pages/1/rebuilt.dxf').write_bytes(b'changed CAD')
        self.assertIn('Host receipt output changed', self.check()['errors'][0])

    def test_path_escape_rejected(self):
        self.index['units'][0]['output'] = '../outside'; self.save_index()
        self.assertIn('Invalid delivery path', self.check()['errors'][0])

    def test_reduced_visual_coverage_rejected(self):
        file = self.folder / 'pages/1/visual-evidence.json'
        value = verifier.read(file); value['regions'][0]['sourceBounds'] = [0,0,100,100]; write(file, value)
        self.assertRegex(self.check()['errors'][0], 'host|Host')

    def test_changed_geometry_rejected_even_with_rewritten_report_hashes(self):
        import ezdxf
        folder = self.folder / 'pages/1'
        drawing = ezdxf.readfile(folder / 'rebuilt.dxf')
        drawing.modelspace().query('LINE')[0].dxf.end = (10, 20, 0)
        drawing.saveas(folder / 'rebuilt.dxf')
        digest = verifier.sha(folder / 'rebuilt.dxf')
        for name, key in [('verification.json','dxfSha256'),('handoff-check.json','sourceDxfSha256'),('visual-evidence.json','dxfSha256'),('acceptance.json','dxfSha256')]:
            value = verifier.read(folder / name); value[key] = digest; write(folder / name, value)
        self.assertRegex(self.check()['errors'][0], 'host|Host')


    def test_missing_host_receipts_rejects_fabricated_reports(self):
        del self.request['hostReceipts']
        self.assertIn('requires immutable', self.check()['errors'][0])
        self.request['hostReceipts']=[]
        self.assertIn('Missing host prepare', self.check()['errors'][0])

    def test_blank_print_pdf_and_rewritten_reports_rejected(self):
        import pymupdf
        folder=self.folder/'pages/1'
        file=folder/'cad-print.pdf'; file.unlink()
        with pymupdf.open() as blank:
            blank.new_page(); blank.save(file)
        visual=verifier.read(folder/'visual-evidence.json');visual['pdfSha256']=verifier.sha(file)
        write(folder/'visual-evidence.json',visual)
        self.assertIn('Host receipt output changed',self.check()['errors'][0])

    def test_acceptance_contract_and_decoration_scope(self):
        regions=[{'id':'0-0'},{'id':'0-1'}]; digest='a'*64
        valid=dict(status='passed',summary='Test current XDTrace visual acceptance',dxfSha256=digest,checkedRegions=['0-0','0-1'],issues=[])
        for patch in [dict(restartStage='recognize'),dict(summary='short'),dict(checkedRegions=['0-0','0-0']),dict(issues=[dict(severity='minor',detail='Small font variation',evidence=['0-0'])]),dict(issues=[dict(stageKey='recognize',severity='minor',detail='x',evidence=[])]),dict(status='needs_revision',issues=[])]:
            with self.subTest(patch=patch),self.assertRaises(ValueError):verifier.acceptance_scope({**valid,**patch},regions,digest)
        scopes=[dict(id='0-0',kind='functional'),dict(id='0-1',kind='decoration',reason='Only outer border and logo')]
        self.assertEqual(verifier.acceptance_scope({**valid,'regionScopes':scopes},regions,digest),{'0-0'})
        with self.assertRaisesRegex(ValueError,'functional regions'):
            verifier.acceptance_scope({**valid,'regionScopes':scopes,'issues':[dict(stageKey='geometry',severity='minor',detail='Border variation',evidence=['0-1'])]},regions,digest)

class AdapterTests(unittest.TestCase):
    def test_current_symbol_properties_groups_and_native_insert(self):
        import ezdxf
        from mcdesign_geometry import build_document
        from cad_symbol_properties import read_properties
        for fixture in (ROOT/'tests/tooling/fixtures/digitize').glob('*.json'):
            with self.subTest(fixture=fixture.name),tempfile.TemporaryDirectory() as temporary:
                exchange=verifier.read(fixture);drawing,_=build_document(exchange)
                path=Path(temporary)/'result.dxf';drawing.saveas(path)
                verifier.verify_cad_data(exchange,path)
                actual=ezdxf.readfile(path)
                self.assertTrue(any(entity.has_xdata('XDTRACE_SYMBOL') for entity in actual.modelspace()))
                if fixture.name.startswith('embedded'):
                    self.assertTrue(any(entity.attribs for entity in actual.modelspace().query('INSERT')))

    def test_font_face_bold_italic_roundtrip(self):
        import ezdxf
        from mcdesign_geometry import encode_document,build_document,compare_documents
        source=ezdxf.new('R2018');source.styles.get('Standard').set_extended_font_data('Test Face',italic=True,bold=True)
        source.modelspace().add_text('Functional label',dxfattribs={'height':2})
        encoded=encode_document(source)
        self.assertEqual((encoded['resources']['textStyles'][0]['fontFamily'],encoded['resources']['textStyles'][0]['fontBold'],encoded['resources']['textStyles'][0]['fontItalic']),('Test Face',True,True))
        exchange=verifier.read(ROOT/'tests/tooling/fixtures/digitize/unmatched-object-with-terminal.json')
        exchange.update(objects=[],wires=[],texts=[],graphicElements=encoded['graphicElements'],resources=encoded['resources'])
        drawing,_=build_document(exchange)
        with tempfile.TemporaryDirectory() as temporary:
            file=Path(temporary)/'font.dxf';drawing.saveas(file)
            actual=ezdxf.readfile(file)
            self.assertTrue(compare_documents(drawing,actual)['passed'])
            actual.styles.get('Standard').set_extended_font_data('Wrong face')
            self.assertFalse(compare_documents(drawing,actual)['passed'])

    def test_library_snapshot_hashes_and_existing_directory(self):
        with tempfile.TemporaryDirectory(prefix='zelos-library-test-') as temporary:
            root = Path(temporary); source = root / 'store'; target = root / 'snapshot'
            file = source / 'revisions/id/manifest.json'; write(file, {'name': 'test'})
            catalog = {'symbols': [{'id': 'id', 'key': 'Symbols/S1', 'files': {'manifest.json': runtime.sha(file)}}]}
            write(source / 'catalog.json', catalog)
            result = runtime.snapshot_library({'library': str(source)}, target)
            self.assertEqual(result['fileCount'], 1)
            self.assertEqual((target / 'Symbols/S1/manifest.json').read_bytes(), file.read_bytes())
            with self.assertRaises(FileExistsError): runtime.snapshot_library({'library': str(source)}, target)
            file.write_text('changed', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'hash mismatch'): runtime.snapshot_library({'library': str(source)}, root / 'second')


if __name__ == '__main__':
    unittest.main()
