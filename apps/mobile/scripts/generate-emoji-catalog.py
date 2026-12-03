"""Generate the Knock reaction catalog from Unicode Emoji and English CLDR data.

Usage: python3 apps/mobile/scripts/generate-emoji-catalog.py \
    emoji-test.txt annotations/en.xml annotationsDerived/en.xml

See emojiCatalogData.LICENSE.txt for the pinned sources and license.
"""

import argparse
import json
import re
import xml.etree.ElementTree as ET
from pathlib import Path


GROUPS = {
    "Smileys & Emotion": "people",
    "People & Body": "people",
    "Animals & Nature": "animals",
    "Food & Drink": "food",
    "Activities": "activity",
    "Travel & Places": "travel",
    "Objects": "objects",
    "Symbols": "symbols",
    "Flags": "flags",
}
FULLY_QUALIFIED = re.compile(r"^[0-9A-F ]+\s*;\s*fully-qualified\s*#\s+(\S+) E\d+\.\d+ (.+)$")
SKIN_TONE = re.compile("[\U0001F3FB-\U0001F3FF]")
OUTPUT = Path(__file__).resolve().parents[1] / "src/features/messages/emojiCatalogData.json"


def normalize_emoji(emoji):
    return emoji.replace("\ufe0f", "")


def load_keywords(annotation_files):
    keywords = {}
    for annotation_file in annotation_files:
        for annotation in ET.parse(annotation_file).iter("annotation"):
            if annotation.get("type") == "tts" or not annotation.text:
                continue
            terms = [term.strip() for term in annotation.text.split("|")]
            keywords[normalize_emoji(annotation.attrib["cp"])] = [
                term for term in terms if term and term not in {"↑↑↑", "∅∅∅"}
            ]
    return keywords


def generate(emoji_test, annotation_files):
    keywords = load_keywords(annotation_files)
    categories = {category: [] for category in dict.fromkeys(GROUPS.values())}
    base_by_emoji = {}
    base_by_name = {}
    tone_variants = []
    for line in emoji_test.read_text(encoding="utf-8").splitlines():
        if line.startswith("# group: "):
            group = line.removeprefix("# group: ")
            continue
        match = FULLY_QUALIFIED.match(line)
        if not match:
            continue
        emoji, name = match.groups()
        category = GROUPS[group]
        terms = keywords.get(normalize_emoji(emoji), [])
        if SKIN_TONE.search(emoji):
            tone_variants.append((emoji, name, terms))
            continue
        row = [emoji, name, "|".join(terms)]
        categories[category].append(row)
        base_by_emoji[normalize_emoji(emoji)] = row
        base_by_name[name] = row

    for emoji, name, terms in tone_variants:
        base_emoji = normalize_emoji(SKIN_TONE.sub("", emoji))
        base = base_by_emoji.get(base_emoji) or base_by_name.get(name.split(":", 1)[0])
        if base is None:
            raise ValueError(f"Emoji {emoji} ({name}) has no base to attach its skin tone to")
        if len(base) == 3:
            base.append([])
        inherited = set(base[2].split("|"))
        base[3].append([emoji, name, "|".join(term for term in terms if term not in inherited)])

    notice = OUTPUT.with_suffix(".LICENSE.txt").read_text(encoding="utf-8")
    with OUTPUT.open("w", encoding="utf-8") as generated:
        generated.write("{\n")
        generated.write('  "license": ' + json.dumps(notice, ensure_ascii=False))
        for category, rows in categories.items():
            generated.write(",\n")
            generated.write(f'  "{category}": [\n')
            generated.write(",\n".join("    " + json.dumps(row, ensure_ascii=False) for row in rows))
            generated.write("\n  ]")
        generated.write("\n}\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("emoji_test", type=Path)
    parser.add_argument("annotations", nargs=2, type=Path)
    args = parser.parse_args()
    generate(args.emoji_test, args.annotations)
