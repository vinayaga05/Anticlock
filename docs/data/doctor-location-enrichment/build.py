"""Build reviewed TNMC location updates from the earlier sheet matches.
Arguments: candidate rows JSON, Gazette JSONL, reviewed facility map JSON,
live evidence directory, output directory.
Only a current roster containing both the registration ID and the corroborating
name within 400 characters qualifies. Review facility selections below manually.
"""
import json,re,sys,hashlib
from pathlib import Path
rows=json.load(open(sys.argv[1]))
register={x['registrationNumber']:x for x in map(json.loads,open(sys.argv[2]))}
facilities=json.load(open(sys.argv[3]))
evidence=Path(sys.argv[4]);out=Path(sys.argv[5]);out.mkdir(exist_ok=True)
accepted=[];pending=[]
for r in rows:
 textpath=evidence/(hashlib.sha256(r[17].split('#')[0].encode()).hexdigest()+'.txt')
 text=textpath.read_text() if textpath.exists() else ''
 hits=list(re.finditer(r'(?<!\d)'+r[5]+r'(?!\d)',text))
 tokens=[w for w in re.findall('[A-Z]+',re.sub(r'^Dr[. ]*','',r[23],flags=re.I).upper()) if len(w)>2]
 if not any(all(w in re.sub('[^A-Z]','',text[max(0,h.start()-400):h.end()+400].upper()) for w in tokens) for h in hits):
  pending.append({'tnmc':r[5],'name':r[4],'facility':r[6],'reason':'Current roster ID and name could not be corroborated','source':r[17]});continue
 if r[5] not in register:raise ValueError('Unknown registration')
 point=facilities.get(r[6])
 # Unresolved campuses receive an address only. No geocoding from a postcode.
 original=register[r[5]]
 links=list(dict.fromkeys([r[17],r[18],r[21]]+ (point['sourceLinks'] if point else [])))
 record={
  **original,'category':'Doctors',
  'subcategory':original['subcategory'],
  'district':r[0],'localBody':r[1] or None,'searchArea':r[3] or None,
  'address':r[6]+', '+r[7], 'latitude':point['latitude'] if point else None,
  'longitude':point['longitude'] if point else None,
  'ward':point.get('ward') if point else None,
  'wardCode':point.get('wardCode') if point else None,
  'sourceUrl':r[17],
  'sourceName': 'Published hospital clinical affiliation' if r[13]=='Hospital clinical affiliation' else 'Published clinic location',
  'sourceLinks':links[:16],
  'license':point['license'] if point else 'Compiled factual practice metadata; source attribution retained',
  'observedAt':'2026-12-29T00:00:00Z',
  'locationEvidence':('Exact TNMC ID and corroborating name on published clinical roster. '+
     ('Roster date '+str(r[16])+'. ' if r[16] else 'Roster undated. ')+
     ('Map point '+point['sourceUrl']+'. ' if point else 'Coordinates unavailable. ')+
     'Hospital affiliation only; confirm current department and outpatient availability before visiting.')[:1000]
 }
 record['sourceName']+=' (roster '+str(r[16] or 'undated')+')'
 if point and 'OpenStreetMap' in point.get('sourceName',''):record['sourceName']+=' · OpenStreetMap contributors'
 elif point:record['sourceName']+=' · '+point.get('sourceName','Open map data')
 accepted.append(record)
assert len(set(x['externalKey'] for x in accepted))==len(accepted)
(out/'doctor-locations.jsonl').write_text(''.join(json.dumps(x,ensure_ascii=False)+'\n' for x in accepted))
(out/'pending.json').write_text(json.dumps(pending,ensure_ascii=False,indent=2))
summary={'registrations':len(register),'candidatesReviewed':len(rows),'addresses':len(accepted),'coordinates':sum(x['latitude'] is not None for x in accepted),'wardCodes':sum(bool(x['wardCode']) for x in accepted),'pendingCandidates':len(pending)}
(out/'summary.json').write_text(json.dumps(summary,indent=2)+'\n')
print(summary)
