"""Create a pending audit checklist from a final result; observations stay empty."""
import argparse
from pathlib import Path
from quality_audit import POLICY
from prepare_pages import sha256_file
from terminal_common import load_json, write_json, ContractError


def prepare_quality_audit(root: Path):
    root = root.resolve()
    target = root / 'recognition-audit.json'
    if target.exists():
        raise ContractError('核对记录已存在，请继续填写已有记录')
    result = load_json(root / 'terminal-result.json')
    crops = load_json(root / 'crop-manifest.json')
    from verify_delivery import artifact_path
    value = {'schema_version': POLICY, 'result_json_sha256': sha256_file(root / 'terminal-result.json'),
             'views': [{'tile_id': tile['tile_id'], 'image_sha256': sha256_file(artifact_path(root, tile['image'])),
                        'status': 'pending'} for region in crops['regions'] for tile in region['tiles']],
             'rows': [{'strip_id': strip['strip_id'], 'row_id': row['row_id'], 'jumper_state': 'pending', 'fields': []}
                      for strip in result['terminal_strips'] for row in strip['rows']], 'jumper_groups': []}
    write_json(target, value)
    return target


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--task-dir', type=Path, required=True)
    print(prepare_quality_audit(parser.parse_args().task_dir))
