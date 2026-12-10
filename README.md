# Roof Tiles

A calm, mobile-first word game with classic scoring, strict offline English
word checking, private two-player pass-and-play, touch/mouse tile dragging,
local saves, and installable PWA support. New games use a 15-by-15 board with
the classic bonus layout and a 100-tile set. Each player holds up to seven
tiles; rack letters keep seven fixed slots as you play.
Each player card quietly shows that player's last completed word or words and
the points earned for that move, separate from their running total. This
survives passes, exchanges, and reloads. Older saves start tracking on the next
word played; a dash means no recorded play yet.
Tap any played board tile to choose an across or down word and view its
definition offline. If an exact spelling is missing, the app may show related
forms or suggest possible base forms; some playable words have no definition.
On touchscreens, the highlighted drop target follows the center of the floating
tile above your finger, including when returning a letter to the shelf. On the
board, the tile snaps to the square it will land on; a red outline marks an
occupied square.
After the first letter is placed, only the board zooms in by 50% around that
area. Drag an empty part of the board to reach other squares. Recalling all
unplayed letters or ending the turn restores the normal board size.
The undo button beside Recall letters returns the most recently placed
unplayed tile to its rack slot; press it repeatedly to recall earlier tiles.
Unplayed board tiles turn green for a valid move with a circular total-score
badge, or clay red with an exclamation badge for an invalid move. The total
includes crossing words and bonuses. Detailed feedback remains available to
screen readers and on tile hover; choosing Play word on an invalid move also
shows the reason. While the dictionary loads, tiles stay neutral with a
waiting badge rather than falsely reporting a word as invalid.
The tiles-left counter sits above the rack. Initial hands and replacement
letters arrive one at a time when that player reveals their rack, with the
counter decreasing for each tile. Draw progress is saved, so hiding the app or
reloading cannot draw twice. Reduced-motion mode reveals new letters instantly.
The engine reserves replacement letters when a turn is committed; pending
letters are included in the displayed bag count until revealed.
The icon buttons above the board explain and confirm passing, exchanging, and
drawing fresh tiles. Each player can use Fresh tiles three times per game, at
most once per turn. The button shows that player's remaining uses. It returns
the entire rack to the bag, shuffles, and draws seven without ending the turn.
Returned letters can reappear; at least seven tiles must be available between
the rack and bag. Uses and draw progress are saved, including across reloads.
Older games start with three uses per player, except that a Fresh tiles use on
the current turn is counted; earlier uses were not recorded.
Existing 11-by-11 games retain their board, bonuses, and progress so they can
be finished. Your games lists local games on this device and lets you start
another without replacing existing games. Existing single-game saves migrate
when the next game is saved. Game details and instructions are under About.
Friends are currently a preview;
online multiplayer is not implemented.

The app follows the visible viewport on launch, refresh, and resize. Home-screen
decoration adapts to the space left after the header, install reminder, and
version footer. In short landscape viewports, the board sits beside the scores
and rack to make better use of the available space. Browser text autosizing is
normalized, and page zoom gestures are disabled where supported; the board's
automatic zoom and panning remain available. Browser or device accessibility
settings may override page zoom restrictions.
In standalone mode, overscroll gestures are disabled where supported to avoid
accidental refresh and browser navigation while playing. System-level edge
gestures may still be handled by the device.

## Run and test

No dependencies or package installation are needed. Use Node.js 24 for checks:

```sh
python3 -m http.server 5173
node --check app.js
node --check sw.js
node --test engine.test.mjs sw.test.mjs dictionary.test.mjs
node deploy/build.mjs
```

The production build copies only public app assets into `dist/`, stamps the
footer with the version from `index.html` and the UTC build time, and generates
a unique offline-cache name for each build. The displayed time is localized
to the player's device and does not change on reload.

## Dictionary

The offline dictionary combines **282,205** lowercase ASCII words of 2-15
letters from three pinned, freely redistributable sources:

- [word-list](https://github.com/sindresorhus/word-list/tree/60b5059f4782080b1b254ac6cca46bb5eb4902ea)
  (MIT), preserving all previously playable entries.
- [Wordnik's game word list](https://github.com/wordnik/wordlist/tree/46e6215d0f90356afe9c8ba4be347e7e98cb425c)
  (MIT), the 2021-07-29 edition.
- [ESDB/SCOWL](https://github.com/en-wl/wordlist/tree/92f7c7b7943e0f51d29a267cb5f402d5ed78f28b)
  (permissive notices), size 85, American/British/Canadian, variant level 1.
  Includes the UK Advanced Cryptics Dictionary, Copyright (c) J Ross
  Beresford 1993-1999. All Rights Reserved.

This adds **12,335** playable words, including ZEN, EW, SELFIE, and BITCOIN.
It is **not** an official Scrabble dictionary or an exact tournament match:
for example, ZENS is still absent. The broader list may accept words that a
particular Scrabble edition does not. These
sources are unmoderated and may contain offensive or adult vocabulary.
Names, abbreviations, punctuation, and accents are not converted into extra
words. ESDB excludes abbreviation/nonword/special/wordpart POS categories
and named categories; the final filter retains only already-lowercase words.

See [`data/word-list-license.txt`](data/word-list-license.txt) for all source
revisions and full redistribution notices, also available offline in How to
play. To reproduce the merged assets using Python 3.12+ (network access
required, no third-party packages):

```sh
python3 deploy/update-dictionary.py
node --test engine.test.mjs sw.test.mjs dictionary.test.mjs
```

The importer verifies SHA-256 checksums, runs ESDB's own export tooling in a
temporary directory, and sorts/deduplicates the result. Builds and games use
the committed assets and never download third-party dictionaries at runtime.

Definitions for 59,585 playable spellings come from Open English WordNet
(CC BY 4.0), via the pinned
[English Dictionary Open Source dataset](https://github.com/CloudBytes-Academy/English-Dictionary-Open-Source/tree/616351c09edb3e57558f41aa500a3c2e73ad535c/v2).
The offline supplement adds English Wiktionary definitions (CC BY-SA 4.0)
from the pinned [dictpack release](https://github.com/igarashitm/dictpack/releases/tag/v2026.12.05.001),
extracted using [Wiktextract](https://kaikki.org/). Together the datasets
provide exact definitions or related forms for 231,564 playable spellings,
including NURR; the remaining words may have no definition. Related forms
can include alternative spellings and inflections. If neither source has a
match, regular inflections may suggest possible base forms using WordNet's
suffix-detachment rules; these are not guaranteed matches. See
[`data/definitions-license.txt`](data/definitions-license.txt) for attribution
and notices, and [`data/wiktionary-license.txt`](data/wiktionary-license.txt)
for Wiktionary attribution and license. Rebuild the definitions with
`python3 deploy/update-definitions.py` followed by
`python3 deploy/update-wiktionary.py` (network access required).

## Install

Open <https://roof-tiles.cody-roof.com/> on your phone or tablet. The browser
offers installation when supported; iPhone/iPad users can use Safari's Share,
Add to Home Screen. The install reminder is hidden in the standalone app.
Installation and offline service workers require HTTPS (or localhost).
Completed turns are saved only in the current browser and origin: local Wi-Fi,
localhost, and the published site do not share saves.

## Deploy

[`deploy/infra.yml`](deploy/infra.yml) provisions an app-specific private S3
bucket, CloudFront OAC distribution, HTTPS, Route 53 aliases, and a deployment
role restricted to the immutable GitHub repository ID and `main` branch.
It uses the account's existing GitHub OIDC provider and ACM certificate.

GitHub OIDC subject customization must include `repository_id` and `ref`.
Set `AWS_ROLE_ARN`, `SITE_BUCKET`, and `DISTRIBUTION_ID` repository secrets from
the corresponding stack outputs. Pushes to `main` test, build, upload, and
invalidate CloudFront using [the deployment workflow](.github/workflows/deploy.yml).
Assets currently have stable filenames, so all use `no-cache` rather than
immutable HTTP caching. The service worker activates after the new offline
shell is fully cached, without waiting for all tabs to close. Open games show
an Update ready / Reload action instead of automatically losing unplayed
letters. Older app versions without that action need one reload after the
new worker activates. Bump the footer version in `index.html` when releasing.
