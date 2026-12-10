#!/usr/bin/env python3
"""Build a compact offline supplement from a pinned Wiktionary dictionary pack."""

import gzip
import hashlib
import json
import sqlite3
import sys
import tempfile
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent.parent
URL = "https://github.com/igarashitm/dictpack/releases/download/v2026.12.05.001/en-en.sqlite.gz"
SHA256 = "001391ac2dab6912ea558dda8acec8fd470bdc14b66999e79e8f62ad96839c65"

if len(sys.argv) > 2:
    raise SystemExit("Usage: python3 deploy/update-wiktionary.py [en-en.sqlite.gz]")
if len(sys.argv) == 2:
    compressed = Path(sys.argv[1]).read_bytes()
else:
    with urlopen(URL) as response:
        compressed = response.read()
if hashlib.sha256(compressed).hexdigest() != SHA256:
    raise SystemExit("Wiktionary pack checksum mismatch.")

words = set((ROOT / "data/words.txt").read_text(encoding="utf-8").splitlines())
existing = set(json.loads((ROOT / "data/definitions.json").read_text(encoding="utf-8")))
needed = words - existing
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
supplement = {"entries": entries, "forms": dict(sorted(forms.items()))}
output = ROOT / "data/wiktionary-definitions.json"
output.write_text(json.dumps(supplement, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8")
print(f"Wrote {len(needed & entries.keys()):,} direct entries and {len(forms):,} related forms to {output}.")
