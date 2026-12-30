"""Field completeness and category-by-district report for the actual export."""
import json,pathlib,csv,collections,sys
out=pathlib.Path(sys.argv[1]);rows=[json.loads(s) for s in (out/'records.jsonl').read_text().splitlines()];coverage=json.loads((out/'coverage.json').read_text());summary=json.loads((out/'summary.json').read_text());districts=sorted(summary['districts'])
with (out/'category-by-district.csv').open('w') as f:
 w=csv.writer(f);w.writerow(['Category ID','Category','Status']+districts+['Total'])
 for c in coverage:w.writerow([c['id'],c['name'],c['status']]+[c['districts'].get(d,0) for d in districts]+[c['records']])
summary['fields']={k:sum(bool(r.get(k)) for r in rows) for k in ['address','phone','email','ward','wardCode','latitude']}
summary['fields']['website']=sum(bool(r['details'].get('website')) for r in rows)
summary['genericRestaurants']=sum('dietary type unspecified' in r['category'] for r in rows)
summary['sourceCheckDates']=sum(bool(r['details'].get('sourceDates')) for r in rows)
summary['sourceEditRange']=[min(r['details']['sourceUpdatedAt'] for r in rows),max(r['details']['sourceUpdatedAt'] for r in rows)]
summary['geometryTypes']=dict(collections.Counter(r['externalKey'].split(':')[1].split('/')[0] for r in rows))
summary['images']=sum(bool(r['details'].get('image')) for r in rows)
summary['rated']=sum(r.get('rating') is not None for r in rows)
(out/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2))
print(json.dumps(summary['fields']))
