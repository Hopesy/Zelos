"""Materialize independently parsed Recad records for geometry/topology checks.

This input is internal verification evidence, not the MCDESIGN exchange schema.
Original object handles are identifiers only; ezdxf allocates fresh unique ones.
"""
from __future__ import annotations

import ezdxf
from ezdxf.entities import factory
from ezdxf.lldxf.extendedtags import ExtendedTags
from ezdxf.lldxf.tagger import internal_tag_compiler
from ezdxf.lldxf.tags import group_tags


def read_snapshot(snapshot):
    if snapshot.get('format') != 'XDTrace.RecadReadback' or snapshot.get('version') != 1:
        raise ValueError('Unsupported independent CAD snapshot')
    doc = ezdxf.new('R2018')
    for key, value in snapshot['header'].items():
        if value is None:
            raise ValueError('Missing independent header value: ' + key)
        doc.header[key] = value

    def load(record, tags=None):
        records = [tags] if tags is not None else list(group_tags(internal_tag_compiler(record['dxf'])))
        entity = factory.load(ExtendedTags(records[0]))
        if entity.dxftype() != record['type']:
            raise ValueError('Record type mismatch')
        # Retain payload, discard writer-local ownership and handle allocation.
        entity.dxf.discard('handle')
        entity.dxf.discard('owner')
        entity.reactors = None
        # This temporary geometry database has fresh handles and no OBJECTS
        # section. Foreign extension dictionaries cannot be rebound here.
        # The independently parsed record retains that reference; the formal
        # DXF is unchanged and is never replaced by this verification copy.
        entity.extension_dict = None
        if entity.xdata:
            for appid in entity.xdata.data:
                if appid not in doc.appids:
                    doc.appids.new(appid)
        if len(records) > 1:
            if entity.dxftype() != 'INSERT' or records[-1][0].value != 'SEQEND':
                raise ValueError('Unsupported compound independent record')
            for tags in records[1:-1]:
                attribute = load({'type': 'ATTRIB'}, tags=tags)
                entity.link_entity(attribute)
        return entity

    for name in ('layers', 'linetypes', 'styles'):
        table = getattr(doc, name)
        for record in snapshot['tables'][name]:
            entry = load(record)
            if entry.dxf.name in table:
                # Keep document defaults' references (e.g. MLEADERSTYLE ->
                # Standard) valid while replacing the table payload exactly.
                previous = table.get(entry.dxf.name)
                attributes = entry.dxf.all_existing_dxf_attribs()
                previous.update_dxf_attribs(attributes)
                previous.xdata = entry.xdata
                if name == 'linetypes': previous.pattern_tags = entry.pattern_tags
                continue
            doc.entitydb.add(entry)
            entry.doc = doc
            table.add_entry(entry)

    mapping = {}
    def add(records, layout):
        for record in records:
            key = 'g-' + record['handle']
            if key in mapping:
                raise ValueError('Duplicate independent entity identity: ' + key)
            entity = load(record)
            layout.add_entity(entity)
            mapping[key] = [entity.dxf.handle]

    for block in snapshot['blocks']:
        p = block['origin']
        layout = doc.blocks.new(block['name'], base_point=(p['x'], p['y'], p['z']))
        add(block['entities'], layout)
    add(snapshot['entities'], doc.modelspace())
    for group in snapshot['groups']:
        members = [doc.entitydb[h] for old in group['handles'] for h in mapping['g-' + old]]
        if not members:
            raise ValueError('Empty independent GROUP: ' + group['name'])
        native = doc.groups.new(group['name'], description=group['description'], selectable=group['selectable'])
        native.set_data(members)
        if group.get('dxf'):
            record = load({'type': 'GROUP', 'dxf': group['dxf']})
            native.xdata = record.xdata
    audit = doc.audit()
    if audit.errors or audit.fixes:
        raise ValueError('Independent snapshot cannot be materialized without repairs: ' + str([(e.code, e.message) for e in [*audit.errors, *audit.fixes]][:12]))
    return doc, mapping
