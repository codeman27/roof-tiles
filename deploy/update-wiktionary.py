#!/usr/bin/env python3
"""Build a compact offline supplement from Wiktionary dictionary extracts."""

import argparse
import gzip
import hashlib
import json
import sqlite3
import tempfile
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent.parent
URL = "https://github.com/igarashitm/dictpack/releases/download/v2026.12.05.001/en-en.sqlite.gz"
SHA256 = "001391ac2dab6912ea558dda8acec8fd470bdc14b66999e79e8f62ad96839c65"
SKIPPED_POS = {"character", "symbol", "romanization", "punctuation"}
KEPT_TAGS = {
    "obsolete", "archaic", "rare", "dated", "historical", "dialectal", "regional",
    "idiomatic", "informal", "colloquial", "slang", "figuratively", "formal", "humorous",
    "transitive", "intransitive", "countable", "uncountable", "British", "US",
    "Scotland", "Ireland", "Australia", "Canada", "nonstandard", "poetic", "literary",
}


def load_from_dictpack(sqlite_gz, needed):
    compressed = Path(sqlite_gz).read_bytes() if sqlite_gz else urlopen(URL).read()
    if hashlib.sha256(compressed).hexdigest() != SHA256:
        raise SystemExit("Wiktionary pack checksum mismatch.")
    with tempfile.TemporaryDirectory() as directory:
        database = Path(directory) / "dictionary.sqlite"
        database.write_bytes(gzip.decompress(compressed))
        with sqlite3.connect(database) as connection:
            all_entries = {}
            for key, headword, part, senses in connection.execute("SELECT key, headword, pos, senses FROM entries"):
                if key != headword or not headword.isascii() or not headword.islower():
                    continue
                for sense in json.loads(senses):
                    gloss = sense.get("g")
                    if not gloss:
                        continue
                    tags = sense.get("t", [])
                    description = f"({', '.join(tags)}) {gloss}" if tags else gloss
                    value = [part or "word", description]
                    entries = all_entries.setdefault(headword, [])
                    if value not in entries:
                        entries.append(value)
            forms = {}
            for form, lemma in connection.execute("SELECT form, lemma FROM forms"):
                if form not in needed or form in all_entries or lemma not in all_entries or form == lemma:
                    continue
                lemmas = forms.setdefault(form, [])
                if lemma not in lemmas:
                    lemmas.append(lemma)
    entries = {word: all_entries[word] for word in sorted((needed & all_entries.keys()) | {
        lemma for lemmas in forms.values() for lemma in lemmas
    })}
    return entries, dict(sorted(forms.items()))


def supplement_from_kaikki(kaikki_path, entries, forms, words, existing):
    needed = words - existing - entries.keys() - forms.keys()
    kaikki_direct = {}
    kaikki_casefold = {}
    kaikki_forms = {}
    kaikki_fallback_gloss = {}
    with gzip.open(kaikki_path, "rt", encoding="utf-8") as handle:
        for line in handle:
            entry = json.loads(line)
            part = entry.get("pos", "")
            if part in SKIPPED_POS:
                continue
            headword = entry.get("word", "")
            if not headword.isascii():
                continue
            spelling = headword.lower()
            is_lower = headword.islower()
            senses_out = []
            form_lemmas = []
            fallback_out = []
            for sense in entry.get("senses", []):
                tags = sense.get("tags", [])
                if "no-gloss" in tags:
                    continue
                glosses = sense.get("glosses") or []
                gloss = glosses[-1].strip() if glosses else ""
                if "form-of" in tags and sense.get("form_of"):
                    for target in sense["form_of"]:
                        lemma = (target.get("word") or "").lower()
                        if lemma and lemma.isascii() and lemma != spelling:
                            form_lemmas.append(lemma)
                    if gloss:
                        val = [part or "word", gloss]
                        if val not in fallback_out:
                            fallback_out.append(val)
                    continue
                if not gloss:
                    continue
                kept = [tag for tag in tags if tag in KEPT_TAGS]
                prefix = ", ".join(kept)
                description = f"({prefix}) {gloss}" if prefix else gloss
                val = [part or "word", description]
                if val not in senses_out:
                    senses_out.append(val)
            if senses_out:
                target = kaikki_direct if is_lower else kaikki_casefold
                bucket = target.setdefault(spelling, [])
                for val in senses_out:
                    if val not in bucket:
                        bucket.append(val)
            if spelling in needed and fallback_out:
                bucket = kaikki_fallback_gloss.setdefault(spelling, [])
                for val in fallback_out:
                    if val not in bucket:
                        bucket.append(val)
            if spelling in needed and form_lemmas:
                for lemma in form_lemmas:
                    if lemma not in kaikki_forms.setdefault(spelling, []):
                        kaikki_forms[spelling].append(lemma)
            if is_lower and senses_out:
                for form in entry.get("forms", []):
                    form_word = form.get("form", "")
                    if form_word in needed and form_word != spelling:
                        if spelling not in kaikki_forms.setdefault(form_word, []):
                            kaikki_forms[form_word].append(spelling)

    added_entries = 0
    added_forms = 0
    for word in sorted(needed):
        if word in kaikki_direct:
            entries[word] = kaikki_direct[word]
            added_entries += 1
        elif word in kaikki_forms:
            valid_lemmas = []
            for lemma in kaikki_forms[word]:
                if lemma in forms:
                    for target in forms[lemma]:
                        if target in entries and target not in valid_lemmas:
                            valid_lemmas.append(target)
                elif lemma in entries:
                    if lemma not in valid_lemmas:
                        valid_lemmas.append(lemma)
                elif lemma in kaikki_direct:
                    entries[lemma] = kaikki_direct[lemma]
                    if lemma not in valid_lemmas:
                        valid_lemmas.append(lemma)
                elif lemma in kaikki_casefold:
                    entries[lemma] = kaikki_casefold[lemma]
                    if lemma not in valid_lemmas:
                        valid_lemmas.append(lemma)
            if valid_lemmas:
                forms[word] = valid_lemmas
                added_forms += 1
            elif word in kaikki_casefold:
                entries[word] = kaikki_casefold[word]
                added_entries += 1
            elif word in kaikki_fallback_gloss:
                entries[word] = kaikki_fallback_gloss[word]
                added_entries += 1
        elif word in kaikki_casefold:
            entries[word] = kaikki_casefold[word]
            added_entries += 1
        elif word in kaikki_fallback_gloss:
            entries[word] = kaikki_fallback_gloss[word]
            added_entries += 1
    return added_entries, added_forms


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dictpack", nargs="?", help="Path to en-en.sqlite.gz (downloads pinned release if omitted)")
    parser.add_argument("--supplement-kaikki", help="Supplement existing/built definitions from kaikki.org English JSONL.gz")
    parser.add_argument("--supplement-only", action="store_true", help="Keep existing wiktionary-definitions.json and only apply --supplement-kaikki")
    args = parser.parse_args()

    words = set((ROOT / "data/words.txt").read_text(encoding="utf-8").splitlines())
    existing = set(json.loads((ROOT / "data/definitions.json").read_text(encoding="utf-8")))
    needed = words - existing
    output = ROOT / "data/wiktionary-definitions.json"

    if args.supplement_only:
        if not args.supplement_kaikki:
            raise SystemExit("--supplement-only requires --supplement-kaikki.")
        current = json.loads(output.read_text(encoding="utf-8"))
        entries, forms = current["entries"], current["forms"]
    else:
        entries, forms = load_from_dictpack(args.dictpack, needed)

    if args.supplement_kaikki:
        added_entries, added_forms = supplement_from_kaikki(args.supplement_kaikki, entries, forms, words, existing)
        print(f"Supplemented {added_entries:,} direct entries and {added_forms:,} related forms from kaikki.org.")

    supplement = {"entries": dict(sorted(entries.items())), "forms": dict(sorted(forms.items()))}
    output.write_text(json.dumps(supplement, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8")
    print(f"Wrote {len(needed & entries.keys()):,} direct entries and {len(forms):,} related forms to {output}.")


if __name__ == "__main__":
    main()
