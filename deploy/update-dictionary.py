"""Rebuild the offline dictionary from pinned, freely redistributable sources."""

import hashlib
import io
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parent.parent
ORIGINAL = "https://raw.githubusercontent.com/sindresorhus/word-list/60b5059f4782080b1b254ac6cca46bb5eb4902ea/"
WORDNIK = "https://raw.githubusercontent.com/wordnik/wordlist/46e6215d0f90356afe9c8ba4be347e7e98cb425c/"
ESDB = "https://api.github.com/repos/en-wl/wordlist/tarball/92f7c7b7943e0f51d29a267cb5f402d5ed78f28b"


def download(url, sha256=None):
    with urlopen(url, timeout=120) as response:
        data = response.read()
    if sha256 and hashlib.sha256(data).hexdigest() != sha256:
        raise ValueError(f"Dictionary source checksum mismatch: {url}")
    return data


def playable(lines):
    return {word for word in lines if re.fullmatch(r"[a-z]{2,15}", word)}


def main():
    import json

    original = download(
        ORIGINAL + "words.txt",
        "2df02fa8ed82d465482ae40c4f9cb52a713baa1d3bfdce1acb2a5fe30420eea8",
    )
    wordnik = download(
        WORDNIK + "wordlist-20210729.txt",
        "bfd1b4eb4ade1ba81e84c7e24248b9a1aecec9d9baa427453b367a83e30e0451",
    )
    archive = download(
        ESDB,
        "972088a5e690ccf02087b502cec28f54f837a129c5260e90a9c7358e50a59b51",
    )
    original_words = playable(original.decode("utf-8").splitlines())
    wordnik_words = playable(json.loads(line) for line in wordnik.decode("utf-8").splitlines())
    with tempfile.TemporaryDirectory(prefix="roof-tiles-dictionary-") as directory:
        with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as source:
            source.extractall(directory, filter="data")
        source_root, = Path(directory).iterdir()
        subprocess.run(
            [sys.executable, "combine.py", "create-db", "scowl.db"],
            cwd=source_root, check=True,
        )
        result = subprocess.run(
            [
                sys.executable, "scowl", "word-list", "85", "A,B,Z,C", "1",
                "--wo-poses=abbr", "--wo-pos-categories=nonword,special,wordpart",
                "--categories=", "--dot=False",
            ],
            cwd=source_root, check=True, capture_output=True, text=True,
        )
        esdb_words = playable(result.stdout.splitlines())
        esdb_license = (source_root / "Copyright").read_text(encoding="utf-8")

    words = original_words | wordnik_words | esdb_words
    if not {"zen", "qi", "za", "qat", "ew", "selfie", "bitcoin"} <= words:
        raise ValueError("The generated dictionary is missing expected game words.")
    if len(words) < 275000:
        raise ValueError("The generated dictionary is unexpectedly small.")
    notices = (
        f"Roof Tiles dictionary sources and redistribution notices\n\n"
        f"This is a merged open word list, not an official Scrabble lexicon.\n"
        f"Only lowercase ASCII words of 2-15 letters are included.\n\n"
        f"word-list (Sindre Sorhus)\nSource: {ORIGINAL}words.txt\n\n"
        + download(ORIGINAL + "license").decode("utf-8")
        + f"\n\nWordnik Wordlist (2021-07-29)\nSource: {WORDNIK}wordlist-20210729.txt\n\n"
        + download(WORDNIK + "LICENSE").decode("utf-8")
        + f"\n\nEnglish Speller Database (ESDB / SCOWL), Kevin Atkinson\nSource: {ESDB}\n"
        "Size 85; American, British (-ise/-ize), and Canadian; variant level 1.\n"
        "Abbreviations, special/nonword/wordpart POS categories, and named\n"
        "categories are excluded. Proper-case, punctuation, and accents are\n"
        "not lowercased or stripped to manufacture additional playable words.\n\n"
        "Includes the UK Advanced Cryptics Dictionary.\n"
        "Copyright (c) J Ross Beresford 1993-1999. All Rights Reserved.\n"
        "Full upstream notices follow verbatim:\n\n"
        + esdb_license
    )
    (ROOT / "data/words.txt").write_text("\n".join(sorted(words)) + "\n", encoding="utf-8")
    (ROOT / "data/word-list-license.txt").write_text(notices, encoding="utf-8")
    print(f"Generated {len(words):,} playable words; added {len(words - original_words):,}.")


if __name__ == "__main__":
    main()
