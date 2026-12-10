#!/usr/bin/env python3
"""Rebuild the offline definition data from the pinned upstream JSON Lines."""

import gzip
import hashlib
import json
import sys
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent.parent
REVISION = "616351c09edb3e57558f41aa500a3c2e73ad535c"
URL = f"https://raw.githubusercontent.com/CloudBytes-Academy/English-Dictionary-Open-Source/{REVISION}/v2/dictionary.jsonl.gz"
SHA256 = "688939ede847d453bdfa3579f77f359923723b6b76f18af4bb6ddafbe7759554"

if len(sys.argv) > 2:
    raise SystemExit("Usage: python3 deploy/update-definitions.py [downloaded-jsonl.gz]")
if len(sys.argv) == 2:
    compressed = Path(sys.argv[1]).read_bytes()
else:
    with urlopen(URL) as response:
        compressed = response.read()
if hashlib.sha256(compressed).hexdigest() != SHA256:
    raise SystemExit("Definition source checksum mismatch.")

words = set((ROOT / "data/words.txt").read_text(encoding="utf-8").splitlines())
definitions = {}
for line in gzip.decompress(compressed).splitlines():
    entry = json.loads(line)
    word = entry["word"]
    if entry["source"] != "oewn" or word not in words or not entry["definition"]:
        continue
    value = [entry["pos"], entry["definition"]]
    entries = definitions.setdefault(word, [])
    if value not in entries:
        entries.append(value)

output = ROOT / "data/definitions.json"
output.write_text(json.dumps(definitions, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8")
print(f"Wrote definitions for {len(definitions):,} playable spellings to {output}.")
