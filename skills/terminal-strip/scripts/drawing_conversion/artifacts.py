"""Atomic portable artifact writes shared by drawing adapters."""
from terminal_common import write_json as write_json_snapshot


def write_json(path, value):
    write_json_snapshot(path, value)
