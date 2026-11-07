"""Cross-view evidence must enrich a stable topology entity without hiding conflicts."""
from copy import deepcopy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).parents[2] / 'skills/terminal-strip/scripts'))
from connection_network import _merge_items


class TopologyStitchTests(unittest.TestCase):
    def cable(self, view):
        return {'cable_id': 'cable-1', 'page': 1,
                'label': {'value': 'C-201', 'confidence': .8, 'evidence_ids': [view+':label'],
                          'candidates': [], 'needs_review': False, 'review_reasons': []},
                'remote_destination': {'value': '控制柜', 'confidence': .7, 'evidence_ids': [view+':remote'],
                                       'candidates': [], 'needs_review': False, 'review_reasons': []},
                'route_polylines_norm': [[[.1, .2], [.1, .8]]], 'conductor_ids': [],
                'evidence_ids': [view+':route'], 'confidence': .8,
                'needs_review': False, 'review_reasons': []}

    def test_two_views_combine_field_and_entity_evidence_idempotently(self):
        first, second = self.cable('v1'), self.cable('v2')
        second['label']['confidence'] = .95
        second['remote_destination']['needs_review'] = True
        second['remote_destination']['review_reasons'] = ['manual_review_required']
        second['needs_review'] = True
        second['review_reasons'] = ['manual_review_required']
        before = deepcopy([first, second])
        merged, errors = {}, []
        _merge_items(merged, [first, second, second], 'cable_id', errors)
        self.assertEqual(errors, [])
        self.assertEqual(len(merged), 1)
        cable = merged['cable-1']
        self.assertEqual(cable['label']['evidence_ids'], ['v1:label', 'v2:label'])
        self.assertEqual(cable['label']['confidence'], .95)
        self.assertEqual(cable['evidence_ids'], ['v1:route', 'v2:route'])
        self.assertTrue(cable['remote_destination']['needs_review'])
        self.assertEqual(cable['review_reasons'], ['manual_review_required'])
        self.assertEqual([first, second], before)

    def test_conflicting_semantics_geometry_or_references_stay_conflicts(self):
        for change in [lambda x: x['label'].update(value='C-202'),
                       lambda x: x['remote_destination'].update(value='另一屏柜'),
                       lambda x: x.update(route_polylines_norm=[[[.2, .2], [.2, .8]]]),
                       lambda x: x.update(conductor_ids=['unexpected'])]:
            first, second = self.cable('v1'), self.cable('v2')
            change(second)
            merged, errors = {}, []
            _merge_items(merged, [first, second], 'cable_id', errors)
            self.assertEqual([e['code'] for e in errors], ['TOPOLOGY_STITCH_CONFLICT'])
            self.assertEqual(merged['cable-1'], first)

    def test_same_label_with_distinct_physical_ids_remains_distinct(self):
        first, second = self.cable('v1'), self.cable('v2')
        second['cable_id'] = 'cable-2'
        second['route_polylines_norm'] = [[[.2, .2], [.2, .8]]]
        merged, errors = {}, []
        _merge_items(merged, [first, second], 'cable_id', errors)
        self.assertEqual(len(merged), 2)
        self.assertEqual(errors, [])


if __name__ == '__main__':
    unittest.main()
