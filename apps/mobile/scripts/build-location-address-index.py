"""Build the geography-only picker index from the reviewed Needs ODbL exports."""

import json
from pathlib import Path
import re
import unicodedata


ROOT = Path(__file__).resolve().parents[3]
SOURCES = (
    ROOT / "docs/data/tn-needs/records.jsonl",
    ROOT / "apps/admin/public/directory-data/py-needs/records.jsonl",
)
OUTPUT = ROOT / "apps/mobile/src/shared/location/locationAddressIndex.json"


def readable(value):
    value = " ".join(str(value or "").split())
    if len(value) > 80 or not any(letter.isalpha() for letter in value):
        return None
    if any(char in value for char in (",", ":", "/", "@")):
        return None
    return value


def key(value):
    return unicodedata.normalize("NFKC", value or "").casefold()


def generate(sources):
    rows = {}
    for source in sources:
        with source.open(encoding="utf-8") as records:
            for line in records:
                record = json.loads(line)
                if record.get("license") != "ODbL-1.0" or record.get("publishable") is not True:
                    continue
                tags = (record.get("details") or {}).get("sourceAddressTags") or {}
                pin = str(tags.get("addr:postcode") or "").strip()
                if not re.fullmatch("[1-9][0-9]{5}", pin):
                    continue
                district = readable(record.get("district"))
                city = readable(tags.get("addr:city") or tags.get("addr:town"))
                locality_key = next((label for label in ("addr:neighbourhood", "addr:suburb", "addr:village", "addr:place") if tags.get(label)), "addr:city")
                area = readable(tags.get(locality_key)) or city
                if not district or not area:
                    continue
                alias = readable(tags.get(locality_key + ":ta"))
                region_key = (key(district), key(city), key(area))
                item = rows.setdefault(region_key, (district, city, area, set(), set()))
                item[3].add(pin)
                if alias and key(alias) != key(area):
                    item[4].add(alias)
    districts = {}
    for district, city, area, pins, aliases in (rows[key] for key in sorted(rows)):
        districts.setdefault(district, []).append({
            "localBody": city,
            "searchArea": area,
            "pincodes": sorted(pins),
            "aliases": sorted(aliases),
        })
    return districts


if __name__ == "__main__":
    OUTPUT.write_text(json.dumps({
        "license": "ODbL-1.0",
        "source": "https://www.openstreetmap.org/copyright",
        "districts": generate(SOURCES),
    }, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
