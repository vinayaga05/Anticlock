"""Normalize fetched OSM records and report every local app category/district.
Run after fetch.py. Uses only the standard library. No fabricated availability."""
import json, pathlib,sys,re,datetime,collections,csv
import puducherry
from classify import categories,record_type,GAPS,generic,RULES,GENERIC
ROOT=pathlib.Path(__file__).resolve().parents[2]
SRC=pathlib.Path(sys.argv[1]);OUT=pathlib.Path(sys.argv[2]);OUT.mkdir(parents=True,exist_ok=True)
taxonomy=json.loads((ROOT/'docs/data/tn-needs/taxonomy.json').read_text())
catalog={c['id']:c for c in taxonomy['categories']}
districts=json.loads((SRC/'districts.geojson').read_text())['features']
boundary='https://github.com/datta07/INDIAN-SHAPEFILES/blob/master/STATES/TAMIL%20NADU/TAMIL%20NADU_DISTRICTS.geojson'
is_py=sys.argv[3:]==['--puducherry']
if is_py:
 boundary='https://github.com/'+puducherry.BOUNDARY.replace('/master/','/blob/master/')
 for f in districts:f['properties']['dist_lgd']=f['properties']['Dist_LGD']
def ring_contains(ring,x,y):
 inside=False;j=len(ring)-1
 for i in range(len(ring)):
  a,b=ring[i],ring[j]
  if (a[1]>y)!=(b[1]>y) and x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]:inside=not inside
  j=i
 return inside
def polygon_contains(poly,x,y):return ring_contains(poly[0],x,y) and not any(ring_contains(hole,x,y) for hole in poly[1:])
shapes=[]
for f in districts:
 g=f['geometry'];polys=g['coordinates'] if g['type']=='MultiPolygon' else [g['coordinates']]
 for poly in polys:
  pts=poly[0];xs=[p[0] for p in pts];ys=[p[1] for p in pts]
  shapes.append((min(xs),min(ys),max(xs),max(ys),poly,f['properties']))
def district_for(x,y):
 hits={}
 for a,b,c,d,poly,props in shapes:
  if a<=x<=c and b<=y<=d and polygon_contains(poly,x,y):hits[props['dtname']]=props
 return next(iter(hits.values())) if len(hits)==1 else None
def lineage(ids):
 result=set(ids)
 for cid in ids:
  c=catalog[cid];result.add('tree:'+c['treeId'])
  seen=set()
  while c.get('parentId') and c['parentId'] not in seen:
   seen.add(c['parentId']);result.add(c['parentId']);c=catalog[c['parentId']]
 return sorted(result)
def web(v):
 from urllib.parse import urlsplit
 try:
  u=urlsplit(v or '')
  return v if u.scheme in ('https','http') and u.hostname and not u.username and not u.password else None
 except ValueError:return None
manifest=json.loads((SRC/'fetch-manifest.json').read_text())
if is_py:puducherry.validate(SRC,manifest,districts,catalog)
now=datetime.datetime.now(datetime.timezone.utc).isoformat()
unique={};observed={}
for file in ['services.json'] if is_py else ['craft-office.json','shops-food.json','sports-health.json','travel-stays.json','specialties-training.json']:
 p=SRC/file
 if not p.exists():continue
 data=json.loads(p.read_text())
 for e in data.get('elements',[]):
  key=e['type']+'/'+str(e['id']);unique[key]=e
  observed[key]=next((r['retrievedAt'] for r in reversed(manifest) if r['file']==file and r['ok']),now)
evidence_keys={key for _,rule in RULES for key in rule}|{key for _,_,rule in GENERIC for key in rule}|{'cuisine','diet:vegetarian','diet:non-vegetarian'}
records=[];rejected=collections.Counter();image_candidates={}
for key,e in sorted(unique.items()):
 t=e.get('tags',{});name=t.get('name',t.get('name:en','')).strip()
 if not name:rejected['unnamed']+=1;continue
 if any(t.get(s) in ('yes','vacant','closed','demolished') for s in ['disused','abandoned','demolished']) or t.get('shop')=='vacant':
  rejected['marked inactive']+=1;continue
 ids=[c for c in categories(t) if c in catalog]
 if is_py:ids=sorted(set(ids+puducherry.associations(t)))
 broad=generic(t)
 if not ids and not broad:rejected['no evidenced category']+=1;continue
 coords=e.get('center',e);lat,lng=coords.get('lat'),coords.get('lon')
 if lat is None or lng is None:rejected['missing point']+=1;continue
 d=district_for(lng,lat)
 if not d:rejected['district not uniquely matched']+=1;continue
 if is_py:
  reason=puducherry.reject(t,d['dtname'])
  if reason:rejected[reason]+=1;continue
 source='https://www.openstreetmap.org/'+key
 name=name[:250];address=t.get('addr:full') or ', '.join(dict.fromkeys(v for v in [t.get('addr:housenumber'),t.get('addr:housename'),t.get('addr:unit'),t.get('addr:street'),t.get('addr:place'),t.get('addr:neighbourhood'),t.get('addr:suburb'),t.get('addr:city'),t.get('addr:town'),t.get('addr:village'),t.get('addr:postcode')] if v))
 cats=lineage(ids)
 cats.extend('tree:'+tree for tree,label in broad)
 recordType=record_type(t)
 label=catalog[ids[0]]['name'] if ids else broad[0][1]
 if t.get('amenity')=='restaurant' and not set(ids).intersection({'rooms.veg_restaurant','rooms.non_veg_restaurant'}):
  label='Restaurant (dietary type unspecified)'
 details={'recordType':recordType,'availability':'unknown','retrievedAt':observed[key],
  'sourceUpdatedAt':e.get('timestamp'),'website':web(t.get('contact:website',t.get('website'))),
  'openingHours':(t.get('opening_hours') or '')[:500] or None,'wheelchair':t.get('wheelchair'),
  'cuisine':(t.get('cuisine') or '')[:500] or None,'dietary':'; '.join(k+'='+v for k,v in t.items() if k.startswith('diet:'))[:500] or None,
  'sourceAddressTags':{k:v[:1000] for k,v in t.items() if k.startswith('addr:')},
  'sourceDates':{k:v[:500] for k,v in t.items() if k in ('check_date','survey:date','last_checked','opening_hours:check_date','check_date:opening_hours','start_date','end_date')},
  'classificationEvidence':{k:v[:1000] for k,v in t.items() if k in evidence_keys},
 }
 r={'externalKey':'tn-needs-osm:'+key,'kind':'business','name':name,'category':label,
  'subcategory':recordType.replace('_',' '),'district':d['dtname'],'districtCode':str(d['dist_lgd']),
  'localBody':t.get('addr:city'),'searchArea':t.get('addr:suburb'),'address':address[:1000] or None,
  'phone':(t.get('contact:phone',t.get('phone')) or '')[:500] or None,'email':(t.get('contact:email',t.get('email')) or '')[:500] or None,
  'latitude':lat,'longitude':lng,'ward':t.get('addr:ward'),'wardCode':t.get('addr:ward:lgd'),
  'sourceUrl':source,'sourceName':'OpenStreetMap contributors','sourceLinks':[source,'https://www.openstreetmap.org/copyright',boundary],
  'license':'ODbL-1.0','observedAt':observed[key],'publishable':True,'serviceCategoryIds':sorted(set(cats)),'details':details,
  'locationEvidence':('OSM node coordinates' if e['type']=='node' else 'OSM '+e['type']+' bounding-box center (approximate location)')+' matched to one district polygon. Boundary file has mixed 2011/2019–20 metadata. Any ward value is a published OSM address tag. Source edits and retrieval do not prove current opening or availability.'}
 if r['ward'] and len(r['ward'])>100:r['ward']=None
 if is_py:puducherry.enrich(r,t)
 image=t.get('wikimedia_commons',t.get('image',''))
 if image.startswith('File:') or image.startswith('https://commons.wikimedia.org/wiki/File:'):image_candidates[r['externalKey']]=image
 records.append(r)
if is_py:records=puducherry.distinct(records,rejected)
(OUT/'records.jsonl').write_text(''.join(json.dumps(x,ensure_ascii=False)+'\n' for x in records))
(OUT/'image-candidates.json').write_text(json.dumps(image_candidates,indent=2))
(OUT/'fetch-manifest.json').write_text(json.dumps(manifest,indent=2))
coverage=[]
for cid,c in catalog.items():
 matched=[r for r in records if cid in r['serviceCategoryIds']]
 coverage.append({'id':cid,'name':c['name'],'tree':c['treeId'],'status':c['status'],'records':len(matched),
  'districts':dict(sorted(collections.Counter(r['district'] for r in matched).items())),
  'note':'Mapped practices only. No registrations inferred.' if is_py and cid=='health.doctors' else 'Existing doctor pipeline preserved' if cid=='health.doctors' else GAPS.get(cid,'Source-tag matched provider/facility records only; schedules, stock and availability unknown.' if matched else 'No matching permitted source records from this fetch. No specific evidence for this category.')})
(OUT/'coverage.json').write_text(json.dumps(coverage,ensure_ascii=False,indent=2))
district_counts=collections.Counter(r['district'] for r in records)
with (OUT/'district-coverage.csv').open('w') as f:
 w=csv.writer(f);w.writerow(['District','LGD','Records'])
 for d in sorted(districts,key=lambda d:d['properties']['dtname']):
  p=d['properties'];w.writerow([p['dtname'],p['dist_lgd'],district_counts[p['dtname']]])
with (OUT/'category-coverage.csv').open('w') as f:
 w=csv.writer(f);w.writerow(['Category ID','Category','Tree','Status','Records','Districts','Gap or record scope'])
 for c in coverage:w.writerow([c['id'],c['name'],c['tree'],c['status'],c['records'],len(c['districts']),c['note']])
summary={'retrievedAt':now,'rawUniqueObjects':len(unique),'records':len(records),'districts':dict(sorted(district_counts.items())),
 'recordTypes':dict(collections.Counter(r['details']['recordType'] for r in records)),'categoriesWithMatches':sum(c['records']>0 for c in coverage),
 'categoriesReported':len(coverage),'imageCandidates':len(image_candidates),'rated':sum(r.get('rating') is not None for r in records),'images':0,
 'jobVacancies':0,'availableRentals':0,'source':'OpenStreetMap','rejected':dict(rejected)}
(OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2))
print(json.dumps(summary,ensure_ascii=False))
