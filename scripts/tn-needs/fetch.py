"""Anonymous public-data fetch. No keys, package installs, or billable APIs.
Raw data remains in the requested output directory for reproducible review."""
import urllib.request, urllib.parse, json, pathlib, datetime, time, hashlib, sys
OUT=pathlib.Path(sys.argv[1]);OUT.mkdir(parents=True,exist_ok=True)
def fetch(url,path,data=None,timeout=180):
 req=urllib.request.Request(url,data=data,headers={'User-Agent':'Knock local directory research / OpenStreetMap attribution retained','Accept':'application/json'})
 started=datetime.datetime.now(datetime.timezone.utc).isoformat()
 try:
  with urllib.request.urlopen(req,timeout=timeout) as res:
   parts=[];deadline=time.monotonic()+180
   while True:
    chunk=res.read(65536)
    if not chunk:break
    parts.append(chunk)
    if time.monotonic()>deadline:raise TimeoutError('Response exceeded 180 second transfer deadline')
    if sum(map(len,parts))>90_000_000:raise ValueError('Response exceeds local size limit')
   b=b''.join(parts)
  (OUT/path).write_bytes(b)
  return {'url':url,'file':path,'retrievedAt':started,'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b),'ok':True}
 except Exception as e:return {'url':url,'file':path,'retrievedAt':started,'ok':False,'error':str(e)}
def main():
 jobs=[
  ('districts.geojson','https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/STATES/TAMIL%20NADU/TAMIL%20NADU_DISTRICTS.geojson',None),
  ('taxonomy-live.json','https://api.anticlock.online/v1/catalog/categories',None),
 
 ]
 manifest=json.loads((OUT/'fetch-manifest.json').read_text()) if (OUT/'fetch-manifest.json').exists() else []
 for file,url,data in jobs:
  if (OUT/file).exists():continue
  r=fetch(url,file,data);manifest.append(r);print(json.dumps(r),flush=True)
  (OUT/'fetch-manifest.json').write_text(json.dumps(manifest,indent=2))
 groups={
  'craft-office':'nwr(area.tn)["name"]["craft"];nwr(area.tn)["name"]["office"];',
  'shops-food':'nwr(area.tn)["name"]["shop"~"^(mobile_phone|computer|electronics|electrical|hardware|doityourself|car|car_repair|motorcycle|bicycle|sports|outdoor|beauty|hairdresser|massage|tattoo|piercing|travel_agency|copyshop|printing|stationery|agrarian|farm|herbalist|chemist|photo|catering|bakery|confectionery|jewelry|pawnbroker)$"];nwr(area.tn)["name"]["amenity"~"^(restaurant|cafe|fast_food|food_court|ice_cream|bureau_de_change|bank|money_transfer|community_centre|events_venue|language_school|music_school|driving_school|training|college|prep_school)$"];',
  'sports-health':'nwr(area.tn)["name"]["leisure"~"^(fitness_centre|sports_centre|pitch|stadium|swimming_pool|dance|fitness_station)$"];nwr(area.tn)["name"]["healthcare"~"^(physiotherapist|alternative|psychotherapist|laboratory|rehabilitation|nurse)$"];nwr(area.tn)["name"]["amenity"~"^(pharmacy|dojo|nursing_home|social_facility)$"];',
  'specialties-training':'nwr(area.tn)["name"]["sport"];nwr(area.tn)["name"]["healthcare:speciality"];nwr(area.tn)["name"]["training"];nwr(area.tn)["name"]["beauty"];',
  'travel-stays':'nwr(area.tn)["name"]["tourism"~"^(hotel|motel|hostel|guest_house|resort|camp_site|chalet|apartment)$"];nwr(area.tn)["name"]["amenity"~"^(taxi|car_rental|cinema|theatre|arts_centre)$"];',
 }
 for group,selectors in groups.items():
  query='[out:json][timeout:120];area["ISO3166-2"="IN-TN"]->.tn;('+selectors+');out center meta;'
  (OUT/(group+'.query')).write_text(query)
  r=fetch('https://overpass-api.de/api/interpreter',group+'.json',urllib.parse.urlencode({'data':query}).encode(),160)
  # A failed public endpoint gets one retry at a documented public alternative.
  if not r['ok']:
   manifest.append(r)
   r=fetch('https://overpass.kumi.systems/api/interpreter',group+'.json',urllib.parse.urlencode({'data':query}).encode(),160)
  manifest.append(r);print(json.dumps(r),flush=True)
  (OUT/'fetch-manifest.json').write_text(json.dumps(manifest,indent=2))
  time.sleep(3)

if __name__=='__main__':main()
