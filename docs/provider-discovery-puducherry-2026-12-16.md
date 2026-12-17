# Puducherry doctor and clinic collection, 16 December 2026

The first citywide search produced **122 private candidates** in the local Anticlock PostgreSQL database. The search covered all 33 municipal wards. **99** records have provisional assignments across **23 wards**. The remaining **23** are held in `py-pdy-ward-pending` for location review. Ten wards still have no assigned leads. Zero means no usable match was assigned during this pass. The collection does not establish that a ward has no clinics.

## Admin review

In the local admin app, open **Provider Discovery → Pending review**. The route is `/provider-discovery`. Reading requires an active admin session with `provider.read`. Decisions require `provider.verify`. No providers were contacted. No profiles, provider applications or public listings were created. The queue is separate from search, Genie and Shop.

1. Start with the 23 unresolved locations. Check the practice address, street segment and side of the street against the municipal references below. Treat every ward assignment as provisional. The current review controls support shortlisting or rejection. They do not yet edit a candidate's ward.
2. Check the seven entries with possible-duplicate hints. A clinic may have several practitioners at one address. Compare the source identifier, exact practice, provider name and service location before deciding. Where source records appeared to represent the same site, the intake kept one record. No automatic merges were made.
3. Check the six low-confidence records and 14 mapped points without street addresses. There are 121 source coordinates, 96 supplied PINs, 18 local landlines and 26 website links. A conflicting coordinate was omitted. No personal mobiles, email addresses or patient information were imported.
4. Eleven records were tagged as individual practitioner leads. Other records include clinics, dental practices, hospitals, traditional medicine and allied health services. Validate the service, current operating status, identity, credentials and permission to publish independently. A shortlist decision does not establish medical registration.

## Results by ward

The links open State Election Commission map sheets. Some sheets are labelled draft. The assignment used the [municipal compendium, Annexure I, PDF pages 31–122](https://sec.py.gov.in/sites/default/files/compendiumvol-ii-municipality.pdf#page=31), the [33-ward map index](https://sec.py.gov.in/pondicherry-municipality-ward-maps), the [ward 30 correction](https://lad.py.gov.in/sites/default/files/g022cor.pdf) and available source addresses and map points. The [2021 amendment](https://sec.py.gov.in/sites/default/files/111-part-i-dated-4-6-2021.pdf) concerns other municipalities. No authoritative polygon containment test was available.

| Ward | Map | Overture | OpenStreetMap | Candidates |
| --- | --- | ---: | ---: | ---: |
| 01 | [Muthialpet (West)](https://sec.py.gov.in/sites/default/files/muthialpetwest.pdf) | 0 | 3 | 3 |
| 02 | [Muthialpet (East)](https://sec.py.gov.in/sites/default/files/muthialpeteast.pdf) | 0 | 0 | 0 |
| 03 | [Solai Nagar](https://sec.py.gov.in/sites/default/files/solainagar.pdf) | 0 | 1 | 1 |
| 04 | [Vaithikuppam](https://sec.py.gov.in/sites/default/files/vaithikuppam.pdf) | 0 | 0 | 0 |
| 05 | [V.O.C. Nagar](https://sec.py.gov.in/sites/default/files/vocnagar.pdf) | 1 | 0 | 1 |
| 06 | [Thiruvalluvar Nagar](https://sec.py.gov.in/sites/default/files/thiruvalluvarnagar.pdf) | 1 | 0 | 1 |
| 07 | [Perumal Koil](https://sec.py.gov.in/sites/default/files/perumalkoil.pdf) | 4 | 3 | 7 |
| 08 | [Kurusukuppam](https://sec.py.gov.in/sites/default/files/kurusukuppam.pdf) | 0 | 2 | 2 |
| 09 | [Raj Bhavan](https://sec.py.gov.in/sites/default/files/rajbhavan.pdf) | 14 | 6 | 20 |
| 10 | [Cathedral](https://sec.py.gov.in/sites/default/files/cathedral.pdf) | 21 | 13 | 34 |
| 11 | [Goubert Nagar](https://sec.py.gov.in/sites/default/files/goubertnagar.pdf) | 0 | 1 | 1 |
| 12 | [Elango Nagar](https://sec.py.gov.in/sites/default/files/elangonagar.pdf) | 1 | 0 | 1 |
| 13 | [Pudupalayam](https://sec.py.gov.in/sites/default/files/pudupalayam.pdf) | 1 | 0 | 1 |
| 14 | [Pillaithottam](https://sec.py.gov.in/sites/default/files/pillaithottam.pdf) | 1 | 1 | 2 |
| 15 | [Sakthi Nagar](https://sec.py.gov.in/sites/default/files/sakthinagar.pdf) | 1 | 1 | 2 |
| 16 | [Anna Nagar](https://sec.py.gov.in/sites/default/files/annanagar.pdf) | 3 | 1 | 4 |
| 17 | [Nellithope](https://sec.py.gov.in/sites/default/files/nellithope.pdf) | 1 | 0 | 1 |
| 18 | [Orleanpet](https://sec.py.gov.in/sites/default/files/orleanpet.pdf) | 0 | 0 | 0 |
| 19 | [Vanarapet](https://sec.py.gov.in/sites/default/files/vanarapet.pdf) | 1 | 0 | 1 |
| 20 | [Periapalli](https://sec.py.gov.in/sites/default/files/periapalli.pdf) | 6 | 2 | 8 |
| 21 | [Vambakeerapalayam](https://sec.py.gov.in/sites/default/files/vambakeerapalayam.pdf) | 0 | 0 | 0 |
| 22 | [Colas Nagar](https://sec.py.gov.in/sites/default/files/colasnagar.pdf) | 0 | 0 | 0 |
| 23 | [Nethaji Nagar](https://sec.py.gov.in/sites/default/files/nethajinagar.pdf) | 0 | 1 | 1 |
| 24 | [Viduthalai Nagar](https://sec.py.gov.in/sites/default/files/viduthalainagar.pdf) | 0 | 0 | 0 |
| 25 | [Mudaliarpet](https://sec.py.gov.in/sites/default/files/mudaliarpet.pdf) | 2 | 1 | 3 |
| 26 | [Bharathidasan Nagar](https://sec.py.gov.in/sites/default/files/bharathidasannagar.pdf) | 1 | 0 | 1 |
| 27 | [Ozhandai Keerapalayam (East)](https://sec.py.gov.in/sites/default/files/ozhandaikeerapalayameast.pdf) | 0 | 1 | 1 |
| 28 | [Ozhandai Keerapalayam (West)](https://sec.py.gov.in/sites/default/files/ozhandaikeerapalayamwest.pdf) | 0 | 0 | 0 |
| 29 | [Nainar Mandapam](https://sec.py.gov.in/sites/default/files/nainarmandapam.pdf) | 0 | 0 | 0 |
| 30 | [Thengaithittu](https://sec.py.gov.in/sites/default/files/thengaithittu.pdf) | 0 | 0 | 0 |
| 31 | [Murungapakkam (East)](https://sec.py.gov.in/sites/default/files/murungapakkameast.pdf) | 0 | 1 | 1 |
| 32 | [Murungapakkam (West)](https://sec.py.gov.in/sites/default/files/murungapakkamwest.pdf) | 0 | 2 | 2 |
| 33 | [Kombakkam](https://sec.py.gov.in/sites/default/files/kombakkam.pdf) | 0 | 0 | 0 |
| | **Assigned provisionally** | **59** | **40** | **99** |
| | Ward pending | 15 | 8 | 23 |
| | **Total** | **74** | **48** | **122** |

## Sources and collection method

- [Overture Maps Places](https://docs.overturemaps.org/guides/places/) release `2026-11-18.0`. The 74 selected source records comprise 69 Meta and five Microsoft places. Every source component of those rows identified [CDLA Permissive 2.0](https://cdla.dev/permissive-2-0/). Each record retains its Overture identifier, release, attribution and confidence in the queue.
- [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The two medical feature queries were retrieved on 16 December 2026. The 48 retained records have direct source element URLs. OpenStreetMap street geometry also informed location screening. Maintain source separation and attribution. Review licence conditions before sharing or republishing any records.
- The scan used the geographic window from 79.751° E to 79.850° E and 11.865° N to 11.966° N. It included neighbouring areas to reduce edge omissions. Searches used healthcare categories and name variants, followed by checks against ward names, aliases, addresses, geographic points and street boundaries. Obvious duplicate sites, unrelated businesses, out-of-area addresses, unidentifiable records and conflicting data were screened out or held for review. Coordinates and source confidence remain unverified. No Google directory records were imported.

## Database checks

The local database is `anticlock` on the existing Docker volume `anticlock_anticlock_pg`. Only the private intake tables, their indexes and the area registry were initialized. The full marketplace migration, production database and deployments were untouched.

The automated intake actor and batch identifier is `11859610-c136-4f6c-b36b-359258145313`. All 122 rows have distinct source references and normalized names, status `candidate`, category `health.doctors` and a licence reference. A new connection read back and compared the names, addresses, areas and source IDs through all five queue pages. An unauthenticated request to the admin route returned HTTP 401.

Of the 330 research tasks, the general doctor and clinic searches for all 33 wards are marked `collecting` with evidence. The remaining 264 specialist searches are pending. No ward is marked complete. Prioritize wards with no assignment and verify the pending location group before using these counts for outreach or coverage decisions.
