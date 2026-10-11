"""Exercise standalone Skill behavior with real subprocesses and file formats."""
from pathlib import Path
from argparse import Namespace
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / 'skills/terminal-strip/scripts'
sys.path.insert(0, str(SCRIPTS))
import runtime
import runtime_support
from drawing_conversion.pipeline import convert_directory, inventory
from prepare_pages import prepare_pages
from PIL import Image
from pypdf import PdfWriter


class RuntimeTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='terminal skill ')
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def invoke(self, *arguments):
        return subprocess.run([sys.executable, str(SCRIPTS / 'runtime.py'), '--cache-dir', str(self.root / 'cache'),
                               *map(str, arguments)], capture_output=True, text=True, encoding='utf-8',
                              env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1'}, cwd=self.root)

    def test_does_not_import_xdterminal(self):
        self.assertIsNone(importlib.util.find_spec('xdterminal'), 'Test must run without XDTerminal installed')
        self.assertFalse(any(name.startswith('xdterminal') for name in sys.modules))

    def test_clean_runtime_can_check_dependencies_without_installing(self):
        result = self.invoke('doctor', '--cad')
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        data = json.loads(result.stdout)
        self.assertTrue(data['ready'])
        self.assertTrue(Path(data['native']['cad']).is_file())
        self.assertFalse((self.root / 'cache').exists(), 'doctor must be read-only')

    def test_launcher_preserves_arguments_cwd_exit_codes_and_source_bytes(self):
        image = self.root / '输入 图片.png'
        Image.new('RGB', (300, 200), 'red').save(image)
        sha = hashlib.sha256(image.read_bytes()).hexdigest()
        result = self.invoke('run', 'inspect_drawing', 'view', '--source', image.name, '--output', 'output/detail.png',
                             '--reason', '核验 带空格路径')
        self.assertEqual(result.returncode, 0, result.stderr)
        meta = json.loads(result.stdout)
        self.assertEqual(meta['reason'], '核验 带空格路径')
        self.assertEqual(meta['source_sha256'], sha)
        self.assertTrue((self.root / 'output/detail.png').exists())
        failed = self.invoke('run', 'inspect_drawing', 'view', '--source', image.name, '--output', 'output/detail.png', '--reason', 'repeat')
        self.assertNotEqual(failed.returncode, 0)
        self.assertEqual(hashlib.sha256(image.read_bytes()).hexdigest(), sha)
        self.assertNotEqual(self.invoke('run', '../outside').returncode, 0)

    def test_configured_native_paths_do_not_silently_fallback(self):
        with patch.dict(os.environ, {'POPPLER_PATH': str(self.root / 'missing')}):
            with self.assertRaisesRegex(RuntimeError, 'Poppler directory'):
                runtime_support.poppler_executable('pdftoppm')
        with patch.dict(os.environ, {'TERMINAL_CAD_CONVERTER': str(self.root / 'missing')}):
            with self.assertRaisesRegex(RuntimeError, 'CAD converter'):
                runtime_support.cad_executable()
        with patch.dict(os.environ, {'TERMINAL_CAD_FONT': str(self.root / 'missing')}):
            with self.assertRaisesRegex(RuntimeError, 'font missing'):
                runtime_support.cad_font()

    def test_setup_lock_rejects_parallel_install_and_releases_on_failure(self):
        cache = self.root / 'cache'
        with self.assertRaisesRegex(ValueError, 'interrupted'):
            with runtime.setup_lock(cache):
                with self.assertRaisesRegex(RuntimeError, 'Another setup'):
                    with runtime.setup_lock(cache):
                        self.fail('Must not enter concurrent install')
                raise ValueError('interrupted')
        self.assertFalse((cache / '.setup.lock').exists())
        with runtime.setup_lock(cache):
            self.assertTrue((cache / '.setup.lock').exists())

    def test_setup_remembers_validated_poppler_and_new_process_uses_it(self):
        native = Path(runtime_support.poppler_executable('pdfinfo')).parent
        cache = runtime.cache_path(self.root / 'cache')
        # No package downloads in this test; the test interpreter already has the pinned packages.
        with patch.object(runtime, 'execute', return_value=Namespace(returncode=0)):
            runtime.install(Namespace(cad=False, wheelhouse=None, poppler_path=native), cache)
        env = os.environ.copy(); env.pop('POPPLER_PATH', None)
        with patch.dict(os.environ, env, clear=True):
            result = self.invoke('doctor')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(Path(json.loads(result.stdout)['native']['pdfinfo']).parent, native)
        previous = (cache / 'native-settings.json').read_bytes()
        with self.assertRaisesRegex(RuntimeError, 'Poppler directory'):
            runtime.install(Namespace(cad=False, wheelhouse=None, poppler_path=self.root / 'missing'), cache)
        self.assertEqual((cache / 'native-settings.json').read_bytes(), previous)
        with patch.dict(os.environ, {'POPPLER_PATH': str(self.root / 'override-missing')}):
            self.assertEqual(runtime.environment(cache)['POPPLER_PATH'], str(self.root / 'override-missing'))

    def test_missing_dependencies_offer_bounded_remediation_without_installing(self):
        with patch.object(runtime, 'poppler_executable', side_effect=RuntimeError('Missing Poppler')):
            result = runtime.check()
        self.assertFalse(result['ready'])
        self.assertIn('setup --poppler-path', result['dependency_guidance'])
        self.assertIn('Do not recursively search', result['dependency_guidance'])

    def test_unsupported_default_python_reuses_a_compatible_interpreter(self):
        default = shutil.which('python')
        if not default:
            self.skipTest('No default Python launcher')
        version = subprocess.run([default, '-c', 'import sys,json; print(json.dumps(list(sys.version_info[:2])))'],
                                 capture_output=True, text=True, timeout=5)
        if version.returncode or (3, 11) <= tuple(json.loads(version.stdout)) < (3, 14):
            self.skipTest('Default Python is already compatible')
        result = subprocess.run([default, str(SCRIPTS / 'runtime.py'), 'doctor'],
                                capture_output=True, text=True, encoding='utf-8', timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue(json.loads(result.stdout)['ready'])

    def test_pdf_and_image_processing_use_portable_dependencies(self):
        source = self.root / 'source'; source.mkdir()
        writer = PdfWriter(); writer.add_blank_page(width=200, height=300)
        with (source / 'one.pdf').open('wb') as stream: writer.write(stream)
        result = convert_directory(source, self.root / 'conversion', progress=lambda _: None, max_side=1024)
        self.assertEqual(result['files'][0]['status'], 'converted')
        self.assertIn('no-native-text', result['files'][0]['pages'][0]['issues'])
        manifest = prepare_pages(source / 'one.pdf', self.root / 'pages', dpi=72)
        self.assertTrue(manifest.is_file())

    def test_failed_inputs_retained_and_successful_files_still_processed(self):
        source = self.root / 'source'; source.mkdir()
        (source / 'bad.dwg').write_bytes(b'bad')
        writer = PdfWriter(); writer.add_blank_page(width=200, height=300)
        with (source / 'good.pdf').open('wb') as stream: writer.write(stream)
        result = convert_directory(source, self.root / 'conversion', progress=lambda _: None, max_side=1024)
        self.assertEqual(result['status'], 'completed_with_errors')
        self.assertEqual([f['status'] for f in result['files']], ['failed', 'converted'])
        self.assertFalse(result['files'][0].get('pages'))
        self.assertEqual((source / 'bad.dwg').read_bytes(), b'bad')

    def test_source_mapping_cannot_escape_and_outputs_cannot_overwrite_inputs(self):
        source = self.root / 'source'; source.mkdir()
        (source / 'one.dwg').write_bytes(b'input')
        mapping = self.root / 'map.json'
        mapping.write_text(json.dumps([{'relative': '工程/原图.dwg', 'stored': 'one.dwg'}]))
        self.assertEqual(inventory(source, mapping)[0]['source_relative_path'], '工程/原图.dwg')
        mapping.write_text(json.dumps([{'relative': '工程/原图.dwg', 'stored': '../outside.dwg'}]))
        with self.assertRaises(ValueError): inventory(source, mapping)
        with self.assertRaises(ValueError): convert_directory(source, source / 'output')
        output = self.root / 'existing'; output.mkdir(); (output / 'keep').write_text('keep')
        with self.assertRaises(ValueError): convert_directory(source, output)
        self.assertEqual((output / 'keep').read_text(), 'keep')


if __name__ == '__main__':
    unittest.main()
