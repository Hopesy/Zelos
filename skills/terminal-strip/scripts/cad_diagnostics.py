"""Conservative ACadSharp diagnostics shared by conversion and host verification.

The three non-graphical style classes below are absent from the flat geometry
contract. Table/section/detail entities still pass the independent entity gate.
All raw messages remain in the audit; unfamiliar messages are blocking.
Source: ACadSharp v3.8.0 IO/Templates/CadDictionaryTemplate.cs and Entities.
"""
import re


def parser_diagnostics(messages, converter):
    known_parser = converter in ('zelos-cad/1 ACadSharp/3.8.0', 'zelos-cad/2 ACadSharp/3.8.0')
    result = []
    for message in messages:
        object_type = None
        if known_parser and isinstance(message, str):
            match = re.fullmatch(r'Unlisted object with DXF name (ACDBDETAILVIEWSTYLE|ACDBSECTIONVIEWSTYLE|CELLSTYLEMAP) has been read as an UnknownNonGraphicalObject', message)
            if match:
                object_type = match[1]
            match = re.fullmatch(r'Entry not found [^|\r\n]+\|[0-9]+ for dictionary (ACAD_SECTIONVIEWSTYLE|ACAD_DETAILVIEWSTYLE)\|[0-9]+', message)
            if match:
                object_type = match[1]
            if re.fullmatch(r'Entry not found ACAD_ROUNDTRIP_2008_TABLESTYLE_CELLSTYLEMAP\|[0-9]+ for dictionary \|[0-9]+', message):
                object_type = 'CELLSTYLEMAP'
        result.append({'code': 'cad-style-metadata' if object_type else 'cad-parser-warning',
                       'severity': 'info' if object_type else 'blocking',
                       'scope': 'non-graphical-style' if object_type else 'source',
                       'message': message, **({'objectType': object_type} if object_type else {})})
    return result
