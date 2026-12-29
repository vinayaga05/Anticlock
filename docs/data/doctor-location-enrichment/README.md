# TNMC location enrichment, 29 December 2026

206 existing TNMC records received a sourced address. 129 also received a facility map point. 35 received a ward number and LGD code. The existing 31,105 registration IDs and the Unverified status are preserved.

204 matches describe a published clinical hospital affiliation. Two describe published clinic locations. A faculty roster establishes a published institutional affiliation. It does not establish a doctor's current outpatient availability or ownership of a private clinic. The app warns users to confirm with the hospital.

The coordinates cover eight selected hospital campuses. People at the same campus share that facility point. 33 records use the ESIC KK Nagar point in Chennai ward 138, LGD 2003. Two use Velammal Medical College in Madurai ward 89, LGD 3042207. Finer rural wards remain blank where available boundaries do not establish membership.

50 of the 256 earlier candidates did not pass the current source check. Their registration records retain their earlier data. The earlier conversation mentioned 257 matches. The two available underlying batch files contain 256 distinct IDs, so this pass reports against those files.

## Evidence and reuse

Identity matching requires the exact TNMC number and corroborating name within 400 characters in the refreshed roster text. source-checks.json records downloaded file hashes. Existing candidate rows had already been reviewed for clinical departments and roles. candidate-evidence.json retains the identity and source fields used, with phone, email and portrait columns removed.

facility-evidence.json contains manually selected map features and their attribution. Map data retains its ODbL-1.0 or CDLA-Permissive-2.0 attribution. Compilation of affiliation and street-address facts does not assert a reuse license over the hospitals' roster documents, text or photos. Those documents remain linked as evidence. No photos, personal contact details or home addresses were added.

## Files

- doctor-locations.csv is the human-readable result.
- doctor-locations.jsonl is the validated import batch.
- pending.json identifies unresolved candidates.
- summary.json contains reconciled counts.
- build.py reproduces the transformation from candidate rows, registration JSONL, reviewed facility map, and downloaded evidence directory.

The existing production importer applied 206 updates after a custom PostgreSQL backup was created and its archive listing checked. Backup location is /root/knock-doctor-locations-20261229.SNvZoR/before.dump. The public API and database confirmed 129 located registration records and 35 ward-coded registration records after import.

The remaining 30,899 registration records have no added practice address from this pass. 30,976 lack a matched practice coordinate and 31,070 lack a matched ward code. Registered-address districts alone do not support navigation or ward assignment.

## App verification

The Android emulator displayed newly enriched TNMC 165584 under Chennai and Ward 138, with a distance of 2.6 km from the selected Chennai geocoding point. Its profile displayed the ESIC hospital address, ward LGD 2003, the Unverified badge and the hospital-affiliation availability notice. 120 focused tests, TypeScript and focused lint passed. A local Android APK was rebuilt and installed. No mobile store release was made.
