import json
from pathlib import Path
import sys
import tempfile
import unittest

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "skills/terminal-strip/scripts"))
from drawing_inventory import prepare_inventory, verify_inventory, inventory_views
from prepare_pages import prepare_pages, sha256_file
from terminal_common import load_json, write_json


class InventoryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        source = self.root / "source.png"
        Image.new("RGB", (300, 400), "white").save(source)
        self.task = self.root / "task"
        prepare_pages(source, self.task)
        prepare_inventory(self.task)
        self.manifest = load_json(self.task / "manifest.json")
        self.view = load_json(self.task / "drawing-inventory-manifest.json")["views"][0]
        self.hashes = [sha256_file(self.task / self.view["image"])]
        self.identity = {
            "schema_version": "zelos.drawing-identity.v1",
            "source_sha256": self.manifest["source"]["sha256"], "result_json_sha256": "a" * 64,
            "regions": [{"view_id": self.view["view_id"], "inspected": True,
                         "observation_ids": ["number", "cabinet", "cable", "destination"]}],
            "observations": [dict(observation_id=oid, kind=kind, page=1, bbox_norm=[.1, .1, .5, .5],
                raw_text=value, evidence_image=self.view["image"], needs_review=False, review_reason=None)
                for oid, kind, value in [
                    ("number", "drawing_number", "TEST-Z-11"), ("cabinet", "source_cabinet", "测试柜A"),
                    ("cable", "cable_label", "TEST-Z01"), ("destination", "remote_destination", "至测试GIS柜B"),
                ]],
            "cable_checks": [{"observation_ids": ["cable"], "cable_id": "c1",
                "destination_observation_ids": ["destination"], "visible_branch_count": 1,
                "conductor_ids": ["w1"], "edge_ids": ["e1"], "status": "complete", "note": ""}],
        }
        self.result = {"connection_network": {
            "cables": [{"cable_id": "c1", "label": {"value": "TEST-Z01"}, "remote_destination": {"value": "测试GIS柜B"}}],
            "conductors": [{"conductor_id": "w1", "cable_id": "c1"}],
            "edges": [{"edge_id": "e1", "edge_type": "core_branch", "cable_id": "c1", "conductor_id": "w1"}],
        }}

    def verify(self, hashes=None):
        write_json(self.task / "drawing-identity.json", self.identity)
        return verify_inventory(self.task, self.manifest, self.result, "a" * 64,
            lambda name: self.task / name, visual_hashes=self.hashes if hashes is None else hashes)[0]

    def test_complete_observations_pass(self):
        self.assertEqual(self.verify(), [])

    def test_full_page_coverage_has_no_gap_and_bounded_images(self):
        for size in ((4961, 7016), (2100, 2100), (400, 300)):
            views = inventory_views({"pages": [{"page": 1, "width_px": size[0], "height_px": size[1]}]})
            coverage = Image.new("1", size)
            for view in views:
                box = view["bbox_px"]
                self.assertLessEqual(max(box[2]-box[0], box[3]-box[1]), 2000)
                coverage.paste(1, tuple(box))
            self.assertEqual(coverage.getextrema(), (1, 1))

    def test_stale_hash_unmatched_exit_and_truncated_destination_fail(self):
        self.identity["result_json_sha256"] = "b" * 64
        self.result["connection_network"]["cables"][0]["remote_destination"]["value"] = "测试柜"
        self.identity["cable_checks"] = []
        errors = self.verify()
        self.assertTrue(any("哈希" in e for e in errors))
        self.assertTrue(any("漏对账" in e for e in errors))
        self.identity["cable_checks"] = [{"observation_ids": ["cable"], "cable_id": "c1",
            "destination_observation_ids": ["destination"], "visible_branch_count": 1,
            "conductor_ids": ["w1"], "edge_ids": ["e1"], "status": "complete"}]
        self.assertTrue(any("完整原文" in e for e in self.verify()))

    def test_shrinking_inventory_or_omitting_view_receipt_fails(self):
        plan = self.task / "drawing-inventory-manifest.json"
        value = load_json(plan)
        value["views"] = []
        write_json(plan, value)
        self.assertTrue(any("遗漏" in e for e in self.verify()))
        self.assertTrue(any("查看回执" in e for e in self.verify(hashes=[])))

    def test_incomplete_branches_and_pending_checks_fail(self):
        self.identity["cable_checks"][0]["visible_branch_count"] = 2
        self.assertTrue(any("逐条追踪" in e for e in self.verify()))
        self.identity["cable_checks"][0]["status"] = "pending"
        self.assertTrue(any("待完成" in e for e in self.verify()))


if __name__ == "__main__":
    unittest.main()
