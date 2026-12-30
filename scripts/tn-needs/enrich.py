"""Attach only reviewed, relevant Commons images with explicit reusable licenses.
Input is the public Commons imageinfo metadata fetched during this run. No media
is downloaded. Rejected subjects remain in the enrichment audit report.
"""
import json, pathlib, sys, re, html
from urllib.parse import urlsplit, urlunsplit
src,out=map(pathlib.Path,sys.argv[1:3])
metadata=json.loads((src/'commons.json').read_text())
pages={p['title']:p for p in metadata['query']['pages'].values()}
# Reviewed subject: the other OSM image points to a traffic bollard, not A1 Chips.
reviewed={'tn-needs-osm:node/13914069422':'File:Kaliyikkavila Vegitable Market.jpg'}
rows=[json.loads(s) for s in (out/'records.jsonl').read_text().splitlines()]
candidates=json.loads((out/'image-candidates.json').read_text())
attached=0
for r in rows:
 r['details']['image']=None
 if r['externalKey'] not in reviewed or candidates.get(r['externalKey'])!=reviewed[r['externalKey']]:continue
 if r['name']!='Kaliyikkavila Vegetable Market':continue
 p=pages[reviewed[r['externalKey']]];i=p['imageinfo'][0];m=i['extmetadata']
 license=m['LicenseShortName']['value']
 if license not in ('CC BY-SA 4.0','CC BY 4.0','CC0'):continue
 url=urlsplit(i['url']);url=urlunsplit((url.scheme,url.netloc,url.path,'',''))
 if urlsplit(url).hostname!='upload.wikimedia.org':continue
 r['details']['image']={'url':url,'sourceUrl':i['descriptionurl'],
 'author':html.unescape(re.sub('<[^>]*>','',m['Artist']['value'])),'license':license,
 'licenseUrl':m['LicenseUrl']['value'].replace('http:','https:'),'caption':'Kaliyikkavila Vegetable Market'}
 attached+=1
(out/'records.jsonl').write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in rows))
summary=json.loads((out/'summary.json').read_text());summary['images']=attached
(out/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2))
audit={'images':attached,'rejectedImages':[{'record':'tn-needs-osm:node/1472619297','file':'File:Bollard RS Puram.jpg','reason':'Traffic bollard photo is unrelated to the business.'}],
 'ratings':{'matched':0,'status':'The bounded public Mangrove dump request yielded no usable export. No aggregate inferred. Google Places not called: no spending authorized and bulk persistence is restricted.'}}
(out/'enrichment-audit.json').write_text(json.dumps(audit,indent=2))
(out/'commons-metadata.json').write_text(json.dumps(metadata,ensure_ascii=False,indent=2))
print(json.dumps(audit))
