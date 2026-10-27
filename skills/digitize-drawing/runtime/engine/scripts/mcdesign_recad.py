"""Independent final-DXF verification and plotting through the Recad service."""
from pathlib import Path
import copy
import shutil
import ezdxf
from mcdesign_exchange import read, write, sha
from mcdesign_geometry import compare_documents
from mcdesign_topology import analyze
from recad_readback import read_snapshot
from recad_client import RecadClient, inline_resources
from recad_plot_policy import plot_policy


def graph_signature(report):
    report = copy.deepcopy(report)
    for item in report['wireGeometryChecks']: item.pop('maxDistance', None)
    return report


def cad_replay(output, service_url=None, plot=False):
    output = Path(output).resolve()
    result = read(output / 'result.json')
    data = read(output / 'source.mcdesign.json')
    client = RecadClient(service_url)
    source = output / 'rebuilt.dxf'
    source_hash = sha(source)
    result.update(cadReadback='not_run', cadTopologyRecomputed='not_run', cadPlot='not_run')
    try:
        report = client.run(source, output / 'cad-readback', {'operation': 'readback'})
        snapshot = read(output / 'cad-readback/readback.json')
        if snapshot['sourceSha256'] != source_hash: raise ValueError('Independent snapshot belongs to a different DXF')
        actual, mapping = read_snapshot(snapshot)
        expected = ezdxf.readfile(source)
        geometry = compare_documents(expected, actual, entity_map=mapping)
        write(output / 'cad-geometry.json', geometry)
        if not geometry['passed']: raise ValueError('Independent DXF geometry differs; inspect cad-geometry.json')
        input_map = read(output / 'entity-map.json')
        actual_map = {key: [new for old in handles for new in mapping['g-' + old.upper()]] for key, handles in input_map.items()}
        topology = analyze(data, actual, actual_map)
        write(output / 'cad-topology.json', topology)
        if graph_signature(topology) != graph_signature(read(output / 'topology.json')):
            raise ValueError('Independent DXF topology differs from the declared reconstruction')
        if report['modelEntityCount'] != len(expected.modelspace()): raise ValueError('Independent entity count mismatch')
        if sha(source) != source_hash: raise ValueError('Final DXF changed during verification')
        # This materialized copy is verification evidence, not the deliverable.
        actual.saveas(output / 'cad-readback.dxf')
        write(output / 'cad-entity-map.json', actual_map)
        result.update(status='cad_rebuilt_verified' if topology['status'] == 'complete' else 'cad_rebuilt_topology_partial',
                      topologyStatus=topology['status'], cadReadback='pass', cadTopologyRecomputed='pass',
                      cadModelEntities=report['modelEntityCount'], cadGeometry=geometry, dxfSha256=source_hash,
                      cadDxfAudit='zero errors and fixes', verificationEngine=report['engine'])
        result['artifacts'].update(cadGeometry='cad-geometry.json', cadTopology='cad-topology.json', cadReadback='cad-readback/readback.json')
        write(output / 'result.json', result)
        if plot:
            settings = data['pages'][0].get('printSettings', {})
            required = ('window', 'paperWidthMm', 'paperHeightMm', 'scaleNumerator', 'scaleDenominator')
            if any(k not in settings for k in required): raise ValueError('CAD plot requires explicit printSettings: ' + str(required))
            policy = plot_policy(data, settings, expected)
            resources, files = inline_resources(data)
            request = {'operation': 'render', 'print': {
                'window': settings['window'], 'paperWidthMm': settings['paperWidthMm'], 'paperHeightMm': settings['paperHeightMm'],
                'marginsMm': {'left': 0, 'right': 0, 'top': 0, 'bottom': 0},
                'scale': {'mode': 'fixed', 'mmPerDrawingUnit': settings['scaleNumerator'], 'denominator': settings['scaleDenominator']},
                'colorMode': 'monochrome', 'dpi': 300, 'png': True,
                'lineCap': policy['lineCap'], 'lineJoin': policy['lineJoin'],
            }}
            rendered = client.run(source, output / 'cad-plot', request, resources, files)
            for original, target in (('drawing.pdf', 'rebuilt.pdf'), ('drawing.png', 'rebuilt.png')):
                shutil.copyfile(output / 'cad-plot' / original, output / target)
            write(output / 'cad-plot-check.json', {'passed': True, 'plannedSettings': settings,
                'printPlanSha256': rendered['printPlanSha256'], 'sourceDxfSha256': source_hash,
                'pdfSha256': sha(output / 'rebuilt.pdf'), 'pngSha256': sha(output / 'rebuilt.png'),
                'print': rendered['print'], 'fonts': rendered['fonts'], 'shxCoverage': rendered['shxCoverage'],
                'pdfValidation': rendered['pdfValidation'], 'plotPolicy': policy})
            result.update(cadPlot='pass')
            result['artifacts'].update(pdf='rebuilt.pdf', png='rebuilt.png', cadPlot='cad-plot-check.json')
        write(output / 'result.json', result)
        return result
    except Exception as error:
        result.update(status='incomplete', error=str(error))
        write(output / 'result.json', result)
        raise
