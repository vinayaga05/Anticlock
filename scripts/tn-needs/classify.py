"""Conservative OSM tag-to-app-category rules. Facilities/providers only.
Unmatched categories stay in the report, including draft sub-tabs."""
import re
# Only explicit service tags qualify. A tree association is a browse location,
# not an assertion that a business offers a particular product or class.
RULES = [
 ('rooms.hotel',{'tourism':'hotel|resort'}),
 ('rooms.lodge',{'tourism':'lodge'}),
 ('rooms.fast_food',{'amenity':'fast_food'}),
 ('rooms.cafe_juice_bar',{'amenity':'cafe'}),
 ('rooms.cake_sweet_stall',{'shop':'confectionery|cake'}),
 ('rooms.veg_restaurant',{'amenity':'restaurant','diet:vegetarian':'only'}),
 ('rooms.non_veg_restaurant',{'amenity':'restaurant','diet:non-vegetarian':'yes|only'}),
 ('rooms.food_truck',{'amenity':'fast_food','fast_food':'food_truck'}),
 ('rooms.cloud_kitchen',{'amenity':'restaurant','restaurant':'cloud_kitchen'}),
 ('home.electrician',{'craft':'electrician|appliance_repair'}),
 ('home.ac',{'craft':'air_conditioning'}),
 ('home.plumber',{'craft':'plumber|carpenter'}),
 ('home.carpenter',{'craft':'carpenter'}),
 ('home.cleaning',{'craft':'house_cleaning|domestic_cleaning|home_cooking'}),
 ('home.driver',{'office':'security'}),
 ('home.interior',{'craft':'painter|renovation'}),
 ('home.civil',{'craft':'mason|civil_engineering'}),
 ('home.agriculture',{'craft':'agricultural_contractor'}),
 ('ecom.property',{'office':'estate_agent|property_management'}),
 ('home.jobs',{'office':'employment_agency'}),
 ('home.automotive',{'shop':'car|car_repair'}),
 ('fitness.gym',{'leisure':'fitness_centre'}),
 ('fitness.personal_trainer',{'office':'personal_trainer'}),
 ('fitness.aerobics_zumba',{'sport':'aerobics|zumba|dance_fitness'}),
 ('fitness.yoga',{'sport':'yoga|meditation'}),
 ('fitness.womens',{'leisure':'fitness_centre','female':'only'}),
 ('fitness.bodybuilding',{'sport':'bodybuilding'}),
 ('fitness.crossfit',{'sport':'crossfit'}),
 ('beauty.parlour_female',{'shop':'beauty'}),
 ('beauty.salon_male',{'shop':'hairdresser'}),
 ('beauty.cosmetology',{'healthcare:speciality':'cosmetology'}),
 ('beauty.makeup',{'beauty':'makeup'}),
 ('beauty.massage',{'shop':'massage'}),
 ('beauty.tattoo',{'shop':'tattoo'}),
 ('beauty.piercing',{'shop':'piercing'}),
 ('fitness.body_wellness',{'beauty':'slimming'}),
 ('sports.outdoor',{'sport':'soccer|cricket|tennis|basketball|volleyball|rugby|hockey|baseball','indoor':'no'}),
 ('sports.indoor',{'sport':'badminton|table_tennis|billiards|chess|squash|bowling','indoor':'yes'}),
 ('sports.table',{'sport':'table_tennis|billiards|chess','indoor':'yes'}),
 ('sports.mma',{'sport':'karate|martial_arts|judo|taekwondo|boxing|mma'}),
 ('sports.archery',{'sport':'archery|shooting'}),
 ('sports.water',{'sport':'swimming|rowing|canoe|kayaking|surfing|sailing|diving'}),
 ('sports.athletics',{'sport':'athletics','indoor':'no'}),
 ('sports.traditional',{'sport':'kabaddi|kho_kho'}),
 ('sports.kids',{'sport':'multi','children':'only'}),
 ('sports.facility_booking',{'leisure':'sports_centre|stadium|pitch|swimming_pool','reservation':'yes|required'}),
 ('wellness.alternate_medicine',{'healthcare:speciality':'ayurveda|siddha|traditional_chinese_medicine'}),
 ('wellness.homeopathy_unani',{'healthcare:speciality':'homeopathy|unani'}),
 ('wellness.naturopathy',{'healthcare:speciality':'naturopathy'}),
 ('wellness.acupuncture',{'healthcare:speciality':'acupuncture|reflexology'}),
 ('beauty.reflexology',{'healthcare:speciality':'reflexology'}),
 ('wellness.reiki',{'healthcare:speciality':'reiki'}),
 ('wellness.psychologist',{'healthcare':'psychologist'}),
 ('wellness.mental_wellness',{'healthcare':'psychotherapist'}),
 ('wellness.varma_cupping',{'healthcare:speciality':'varma|cupping'}),
 ('wellness.nutrition_clinical',{'healthcare:speciality':'nutrition|dietitian'}),
 ('wellness.nutrition_sports',{'healthcare:speciality':'sports_nutrition'}),
 ('health.physiotherapist',{'healthcare':'physiotherapist'}),
 ('health.nursing',{'healthcare':'nurse'}),
 ('health.pharmacy',{'amenity':'pharmacy'}),
 ('health.laboratory',{'healthcare':'laboratory'}),
 ('health.scan',{'healthcare:speciality':'ct|mri|ultrasound'}),
 ('health.medical_transport',{'amenity':'ambulance_station'}),
 ('health.doctors.dentist',{'healthcare':'dentist'}),
 ('tours.india',{'office':'tour_operator','tourism:destination':'india'}),
 ('tours.transport',{'amenity':'car_rental'}),
 ('tours.photography',{'craft':'photographer|videographer','photography':'event|wedding'}),
 ('tours.venues',{'amenity':'events_venue|conference_centre','reservation':'yes|required'}),
 ('tours.event_management',{'office':'event_management'}),
 ('tours.entertainment',{'craft':'dj'}),
 ('course.school_tuition',{'office':'tutoring','tutoring':'school|home'}),
 ('course.music',{'amenity':'music_school|dance_school'}),
 ('course.language',{'amenity':'language_school'}),
 ('course.design',{'training':'design|vocational'}),
 ('course.app_dev',{'training':'computer|it'}),
 ('course.competitive_exams',{'training':'competitive_exams'}),
 ('course.sports_coaching',{'training':'sports'}),
 ('course.career_guidance',{'training':'career_guidance|job_training'}),
 ('services.e_sevai',{'government':'e_sevai|certificate_service'}),
 ('services.documents',{'shop':'copyshop|printing'}),
 ('services.documents',{'craft':'printer'}),
 ('services.payments',{'amenity':'money_transfer'}),
 ('services.finance',{'shop':'pawnbroker','pawn':'jewellery|gold'}),
 ('services.insurance',{'office':'insurance'}),
 ('services.banner_printing',{'printing':'banner|flex'}),
 ('services.signage',{'printing':'id_card|board'}),
 ('services.devices',{'shop':'mobile_phone|computer'}),
 ('services.solar_cctv',{'craft':'solar_panel_installer|cctv_installer'}),
 ('services.solar_cctv',{'shop':'solar|cctv'}),
 ('entertainment.cinema_shows',{'amenity':'cinema|theatre'}),
]
GENERIC = [
 ('rooms_restaurant','Restaurant (dietary type unspecified)',{'amenity':'restaurant'}),
 ('rooms_restaurant','Food business',{'amenity':'ice_cream|food_court'}),
 ('rooms_restaurant','Bakery',{'shop':'bakery'}),
 ('rooms_restaurant','Accommodation provider',{'tourism':'hostel|guest_house|apartment|chalet|motel'}),
 ('home_services','Repair provider',{'craft':'electronics_repair|hvac'}),
 ('home_services','Cleaning or catering provider',{'craft':'cleaning|cleaner|caterer'}),
 ('home_services','Catering provider',{'shop':'catering'}),
 ('home_services','Construction or finishing provider',{'craft':'plasterer|tiler|interior_decorator|builder'}),
 ('home_services','Agricultural retailer',{'shop':'agrarian|farm'}),
 ('home_services','Motorcycle business',{'shop':'motorcycle|motorcycle_repair'}),
 ('fitness','Fitness or dance facility',{'leisure':'dance|fitness_station'}),
 ('fitness','Fitness location',{'sport':'fitness|gymnastics|weightlifting'}),
 ('sports','Sports facility',{'leisure':'sports_centre|stadium|pitch|swimming_pool|track'}),
 ('sports','Sports location',{'sport':'soccer|cricket|tennis|basketball|volleyball|rugby|hockey|baseball|badminton|table_tennis|billiards|chess|squash|bowling|athletics|multi|cycling|hiking|climbing'}),
 ('sports','Sports retailer',{'shop':'sports|outdoor|bicycle'}),
 ('sports','Dojo',{'amenity':'dojo'}),
 ('health','Radiology provider',{'healthcare:speciality':'radiology'}),
 ('wellness','Alternative medicine provider',{'healthcare':'alternative'}),
 ('tours_events','Travel agency',{'shop':'travel_agency'}),
 ('tours_events','Travel agency',{'office':'travel_agent'}),
 ('tours_events','Taxi provider',{'amenity':'taxi'}),
 ('tours_events','Photography business',{'craft':'photographer|photographic_laboratory|videographer'}),
 ('tours_events','Venue',{'amenity':'events_venue|community_centre|conference_centre'}),
 ('tours_events','Campsite',{'tourism':'camp_site'}),
 ('course_training','Education provider',{'office':'educational_institution|tutoring'}),
 ('course_training','Education provider',{'amenity':'prep_school|driving_school|training'}),
 ('local_services','Stationery shop',{'shop':'stationery'}),
 ('local_services','Currency exchange',{'amenity':'bureau_de_change'}),
 ('local_services','Financial services',{'office':'financial|financial_advisor'}),
 ('local_services','Pawnbroker',{'shop':'pawnbroker'}),
 ('local_services','Sign maker',{'craft':'signmaker'}),
 ('local_services','Electronics shop',{'shop':'electronics'}),
 ('local_services','Security business',{'shop':'security'}),
 ('local_services','Security installer',{'craft':'security_system_installer'}),
]
def matches(tags, conditions):
 return all(any(re.fullmatch(pattern,term.strip()) for term in tags.get(key,'').split(';')) for key,pattern in conditions.items())

def generic(tags):
 return [(tree,label) for tree,label,conditions in GENERIC if matches(tags,conditions)]

def categories(tags):
 found=set()
 for category, conditions in RULES:
  if matches(tags,conditions):
   found.add(category)
 if tags.get('diet:vegetarian')=='only' and 'rooms.non_veg_restaurant' in found:
  found.difference_update({'rooms.veg_restaurant','rooms.non_veg_restaurant'})
 return sorted(found)
def record_type(tags):
 if tags.get('office')=='employment_agency':return 'employment_agency'
 if tags.get('office') in ('estate_agent','property_management'):return 'property_business'
 if tags.get('tourism') in ('hotel','motel','resort','hostel','guest_house','apartment','chalet'):return 'accommodation_provider'
 if tags.get('amenity') in ('restaurant','fast_food','food_court','cafe','ice_cream'):return 'food_business'
 if tags.get('office')=='tutoring' or tags.get('amenity') in ('music_school','language_school','training','prep_school','driving_school') or tags.get('training'):return 'training_provider'
 if tags.get('amenity') in ('events_venue','community_centre','conference_centre','cinema','theatre'):return 'venue'
 if tags.get('office')=='educational_institution':return 'education_provider'
 if tags.get('sport') and not tags.get('leisure') and not tags.get('shop'):return 'sports_location'
 if tags.get('shop'):return 'shop'
 if tags.get('leisure') in ('track','dance','fitness_station','sports_centre','pitch','stadium','swimming_pool','fitness_centre'):return 'sports_or_fitness_facility'
 return 'service_provider'
GAPS={
 'home.jobs':'Employment agency providers only. No licensed, current job-vacancy feed fetched.',
 'ecom.property':'Property businesses only. No current rental availability, price or property advert inferred.',
 'tours.party':'No current events feed with reusable event dates/tickets established.',
 'tours.devotional':'No current festival listing feed established.',
 'course.online_certifications':'No provider course availability or certification feed established.',
 'rooms.non_veg_restaurant':'Only explicit dietary tags qualify. Restaurants with unknown diet are unclassified here.',
}
