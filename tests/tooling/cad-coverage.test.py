"""Regression for sixth-round empty viewports, parser warnings and geometry gates."""
import copy
from pathlib import Path
import sys
import unittest
sys.path.insert(0, str(Path(__file__).parents[2] / 'skills/terminal-strip/scripts'))
from cad_diagnostics import parser_diagnostics
from drawing_conversion.coverage import layout_coverage, intersects
from drawing_conversion.renderer import font_path


class CadCoverageTests(unittest.TestCase):
    def setUp(self):
        self.font = str(font_path())
        self.outline = {'kind':'path','handle':'frame','layer':'0','points':[[0,0],[100,0],[100,100],[0,100]],'closed':True,'filled':False}
        self.camera = {'handle':'v2','representsPaper':False,'activeStatus':1,'status':0,'hasBoundary':False,
            'width':8,'height':6,'viewHeight':6,'viewCenter':[6,4.5],'viewTarget':[0,0,0],
            'viewDirection':[0,0,1],'twistAngle':0,'frozenLayers':[]}
        self.scene = {'layouts':[
            {'name':'Model','paperSpace':False,'entities':[self.outline], 'issues':{},'issueDetails':[], 'viewportCount':0,'viewports':[]},
            {'name':'Layout1','paperSpace':True,'entities':[],'issues':{},'issueDetails':[],'viewportCount':2,
             'viewports':[{**self.camera,'handle':'v1','representsPaper':True},self.camera]}]}

    def paper(self):
        return layout_coverage(self.scene,self.font)[1]

    def test_empty_camera_inside_outline_is_proven_with_geometry(self):
        paper=self.paper()
        self.assertTrue(paper['emptyVerified'])
        self.assertEqual(paper['viewports'][1]['intersectingEntities'],0)
        self.assertEqual(paper['viewports'][1]['modelBounds'],[2,1.5,10,7.5])

    def test_crossing_line_and_enclosing_fill_require_rendering(self):
        self.scene['layouts'][0]['entities'].append({**self.outline,'handle':'line','points':[[0,4],[20,4]],'closed':False})
        self.assertFalse(self.paper()['emptyVerified'])
        self.assertEqual(self.paper()['viewports'][1]['intersectingHandles'],['line'])
        self.scene['layouts'][0]['entities'].pop()
        self.outline['filled']=True
        self.assertFalse(self.paper()['emptyVerified'])

    def test_segment_touching_and_diagonal_miss(self):
        self.assertTrue(intersects({**self.outline,'points':[[0,1.5],[20,1.5]],'closed':False},[2,1.5,10,7.5],self.font))
        self.assertFalse(intersects({**self.outline,'points':[[0,20],[20,0]],'closed':False},[2,2,3,3],self.font))

    def test_unsupported_camera_unknown_geometry_or_legacy_scene_stay_unresolved(self):
        for changes in ({'status':1},{'hasBoundary':True},{'twistAngle':.5},{'viewDirection':[0,1,1]}):
            original=copy.deepcopy(self.camera);self.camera.update(changes)
            self.assertFalse(self.paper()['emptyVerified'],changes)
            self.camera.clear();self.camera.update(original)
        self.scene['layouts'][0]['issues']={'unsupported-entity:Table':1}
        self.assertFalse(self.paper()['emptyVerified'])
        self.scene['layouts'][0]['issues']={}
        del self.scene['layouts'][1]['viewports']
        self.assertFalse(self.paper()['emptyVerified'])

    def test_off_camera_and_frozen_layers_have_explicit_evidence(self):
        self.outline['filled']=True
        self.camera['activeStatus']=0
        self.assertEqual(self.paper()['viewports'][1]['status'],'off')
        self.assertTrue(self.paper()['emptyVerified'])
        self.camera['activeStatus']=1;self.camera['frozenLayers']=['0']
        self.assertTrue(self.paper()['emptyVerified'])

    def test_only_versioned_style_metadata_is_informational(self):
        known='Unlisted object with DXF name ACDBDETAILVIEWSTYLE has been read as an UnknownNonGraphicalObject'
        dictionary='Entry not found Metric50|905 for dictionary ACAD_SECTIONVIEWSTYLE|424'
        unknown=known.replace('ACDBDETAILVIEWSTYLE','TABLE')
        values=parser_diagnostics([known,dictionary,unknown,'missing entity'], 'zelos-cad/2 ACadSharp/3.8.0')
        self.assertEqual([item['severity'] for item in values],['info','info','blocking','blocking'])
        self.assertEqual(parser_diagnostics([known],'future-parser')[0]['severity'],'blocking')


if __name__ == '__main__': unittest.main()
