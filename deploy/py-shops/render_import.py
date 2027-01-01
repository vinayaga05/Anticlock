"""Render the guarded psql payload for the reviewed Puducherry shop batch."""

import csv
import hashlib
import io
import json
import sys
import uuid
from pathlib import Path


SNAPSHOT_SHA256 = 'e6c61e6e921e4e2dc67f2fc8d9d1d58b92b819d7953b2849036a44a319009e7e'
COLUMNS = (
    'sourceId', 'name', 'tamilName', 'category', 'city', 'address', 'latitude',
    'longitude', 'district', 'sourceUrl', 'sourceName', 'license', 'retrievedAt',
)
MARKER = '-- PY_SHOPS_CSV --\n'


def render(records_file):
    raw = records_file.read_bytes()
    if hashlib.sha256(raw).hexdigest() != SNAPSHOT_SHA256:
        raise ValueError('The file does not match the reviewed 640-shop snapshot')

    data = io.StringIO(newline='')
    writer = csv.writer(data, lineterminator='\n')
    for line in raw.decode('utf-8').splitlines():
        row = json.loads(line)
        if set(row) != (set(COLUMNS) | {'details'}):
            raise ValueError('Unexpected columns in the reviewed snapshot')
        if row['sourceId'] != str(uuid.uuid5(uuid.NAMESPACE_URL, row['sourceUrl'])):
            raise ValueError('OSM URL does not match the deterministic shop ID')
        writer.writerow([
            *(row[key] for key in COLUMNS),
            json.dumps(row['details'], ensure_ascii=False, separators=(',', ':')),
        ])

    template = Path(__file__).with_name('import.sql').read_text(encoding='utf-8')
    if template.count(MARKER) != 1:
        raise ValueError('Missing or ambiguous CSV marker in the SQL template')
    return template.replace(MARKER, data.getvalue())


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('usage: render_import.py records.jsonl > payload.sql')
    sys.stdout.write(render(Path(sys.argv[1])))
