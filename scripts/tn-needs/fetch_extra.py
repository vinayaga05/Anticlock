"""Incremental source query for explicit subtype tags not in the initial groups."""
import json,urllib.parse
from fetch import fetch,OUT
q='[out:json][timeout:120];area["ISO3166-2"="IN-TN"]->.tn;(nwr(area.tn)["name"]["sport"];nwr(area.tn)["name"]["healthcare:speciality"];nwr(area.tn)["name"]["training"];nwr(area.tn)["name"]["beauty"];);out center meta;'
(OUT/'specialties-training.query').write_text(q)
r=fetch('https://overpass-api.de/api/interpreter','specialties-training.json',urllib.parse.urlencode({'data':q}).encode(),160)
m=json.loads((OUT/'fetch-manifest.json').read_text());m.append(r);(OUT/'fetch-manifest.json').write_text(json.dumps(m,indent=2));print(json.dumps(r))
