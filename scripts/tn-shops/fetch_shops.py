"""Fetch the statewide shop layer, using the Needs fetcher and district dataset."""
import json
import pathlib
import sys
import urllib.parse

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'tn-needs'))
from fetch import fetch, OUT

query = '[out:json][timeout:120];area["ISO3166-2"="IN-TN"]->.tn;nwr(area.tn)["shop"][~"^name(:en|:ta)?$"~"."];out center meta;'
(OUT / 'shops.query').write_text(query)
manifest = []
if not (OUT / 'districts.geojson').exists():
    manifest.append(fetch('https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/STATES/TAMIL%20NADU/TAMIL%20NADU_DISTRICTS.geojson', 'districts.geojson'))
for host in ('overpass-api.de', 'overpass.kumi.systems'):
    result = fetch('https://' + host + '/api/interpreter', 'shops.json',
                   urllib.parse.urlencode({'data': query}).encode())
    manifest.append(result)
    print(result, flush=True)
    (OUT / 'fetch-manifest.json').write_text(json.dumps(manifest, indent=2))
    if result['ok'] and not json.loads((OUT / 'shops.json').read_text()).get('remark'):
        break
else:
    sys.exit('No complete response from Overpass')
