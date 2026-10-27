"""Extract exactly one explicitly selected TTC face, without font substitution."""
import base64
from io import BytesIO
from pathlib import Path
import sys
from fontTools.ttLib import TTCollection

file, index = Path(sys.argv[1]), int(sys.argv[2])
collection = TTCollection(file, lazy=False)
if not 0 <= index < len(collection.fonts):
    raise ValueError('TTC faceIndex is outside the collection')
font = collection.fonts[index]
font.recalcTimestamp = False
buffer = BytesIO()
font.save(buffer, reorderTables=False)
sys.stdout.write(base64.b64encode(buffer.getvalue()).decode('ascii'))
