# Roof Tiles

A calm, mobile-first online word game for friends with offline English
word checking, touch/mouse tile dragging, and installable PWA support.
The app uses a single dark, warm "Lamplight" look: a felt card-table board under
a soft lamp glow, ivory tiles, and amber highlights.
New games use a 15-by-15 board with
the classic bonus layout and a 100-tile set. Each player holds up to seven
tiles; rack letters keep seven fixed slots as you play.
Your opponent's card sits above the board and yours sits below it, beside your
letters; the player whose turn it is gets a warm spotlight. Each card shows
whose turn it is or that player's last completed word and its points, separate
from their running total. This survives passes, exchanges, and reloads.
Tap a card to list that player's past plays, then tap a play to see how it
scored: each tile's points, letter and word multipliers, every crossing word,
and any length bonus. Every tile on the board also shows its own points.
Playing five letters from the shelf in one turn adds 10 points, six adds 20, and
all seven adds 40. Tiles are worth 1 point (A E I O R S T), 2 (D L N U), 3 (G Y),
4 (B F H P), 5 (M W), 6 (C K V), or 10 (J Q X Z); blanks are worth 0. Games
started before 0.5.0 finish with their original tile points and length bonus
(50 for seven letters only), because each turn is verified by replaying it.
Players need 0.5.0 or later to open games created with the new scoring.
Newly played tiles glint and send up a few embers, scores count up with a
floating "+points" chip, and Play word shows the move's score once it is valid.
Your own turns also earn a celebration: a sparkle at 15 points, confetti and a
banner at 30, and full fireworks at 45. Reduced-motion mode shows only the banner.
Tap any played board tile, even while waiting for your turn, to choose an across
or down word and view its definition offline. If an exact spelling is missing, the app may show related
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
The shuffle button to the right of the rack rearranges the letters still on it
to help spot new words, including while waiting for another player. It only
changes the display order on this device; the order resets when the rack changes.
Unplayed board tiles glow green for a valid move with a circular total-score
badge, or clay red with an exclamation badge for an invalid move. The total
includes crossing words and bonuses. Detailed feedback remains available to
screen readers and on tile hover; choosing Play word on an invalid move also
shows the reason. While the dictionary loads, tiles stay neutral with a
waiting badge rather than falsely reporting a word as invalid.
Three stars above the board rate a valid unplayed word against every play available
with the current letters and board: one star is below the average score, two is
average or better, and three is at least 75% of the best possible score. The search
runs in short slices in the background from the start of the turn, so stars may take
a moment to appear on slower phones.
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
The Hint button opens a pane with the best word tried this turn and its points;
looking is free. A second button in the pane spends the hint, which marks one
empty square next to a played letter (or the center star on the first move) with
a horizontal or vertical direction. A
higher-scoring word runs through that square; the word, its letters, and its
score stay secret. The
hint aims halfway between the best attempt and the best possible score, so it
improves as attempts do. The mark clears once an attempt matches the hinted
word's score. Each player gets five hints per game, at most one per turn, and a
hint is not spent when nothing scores higher. Attempts and hints are saved only on this
device and are not sent to other players. Using Fresh tiles clears the turn's
best attempt and hint because the letters have changed.
Hardcore mode is an option when starting a new game, and applies to everyone in it.
Placed letters show only their potential points: the badge and tiles stay amber
whether or not the word is real. Each turn allows three tries, with a warning
before each one and "Last chance! Make sure it’s a word." before the third. A third
miss skips the turn, which counts as a turn without points like a pass. Letters in
an impossible position are still marked and never use a try; nor does a word that
already failed this turn. Hints and star ratings are off because they would reveal
real words. Misses are saved on this device before they are shown, so reloading does
not restore tries; a modified client could still bypass this. Players need 0.6.1 or
later to join a Hardcore game.
Roof Tiles is online-only. Game details and instructions are under About.
On first launch, create an account or restore an existing encrypted backup.
After setup, Home welcomes you by name. Its Friends card opens the Friends screen, where you can share
your friend code, find a friend by theirs, answer friend requests and message friends; the card shows a
count of unread messages and incoming requests. Once a friend
request is accepted, send a game request from Your games.
On reopening, a cached local startup summary renders Home immediately on the
first paint while the account, dictionary, online game history, and relay
connections finish verifying in the background. If no cached summary exists
yet, a neutral opening screen stays visible until local data is ready, rather
than flashing account setup or an empty game list.
Use Back to return to the previous screen or menu. Browser back navigation
also returns through the screens and menus opened in the current session.
Friends have a public name and four-digit friend code and can search for
another player by their exact code. If a code matches multiple players, compare
the verification key shared by your friend through a trusted channel.
Players can send, accept or decline encrypted friend requests and play online
games with up to three friends on Your games. Every invited player must accept
before the game begins. New invitations include a random handful of wordplay.
Turns are sent after play, pass or exchange; moving and
recalling letters and using Fresh tiles do not send a turn. A saved turn must
be confirmed by the relays before it is marked sent. Any player can resign a
game in progress from its card on Your games, even while waiting for the other
players once the game is up to date. The resignation is sent like a turn and
ends the game at the last position the resigner saw, so a turn another player sent
at the same time is not applied, unless that turn ended the game. A
resignation can't be withdrawn by playing on, and a game that finished normally
is never changed by a later resignation. The other players see a highlighted "You won!" card until they open it or
choose Got it. One resignation counts as a loss for the resigner and a win for
the other players, whatever the score; multiple resignations count as a tie.
Online game data is encrypted from
relays, but contains every rack and the bag, so a technically curious opponent
can inspect them. The name, code
and public key are published to the selected relays; the private key stays in
this browser's storage. Profile offers an encrypted backup containing the
identity, friend records and saved stats, and can restore it using the backup
password. Close other Roof Tiles tabs and windows before restoring. Active
games and newer activity depend on relay history and are not guaranteed by the
backup. Device linking is not available yet.
The menu's Profile screen shows your name, friend code, and completed-game stats on this device,
including overall and friend records and personal bests. Conflicting or
incomplete known histories are excluded and flagged; unavailable histories
may leave the record incomplete.
Players can opt in to notifications for incoming turns, friend and game requests,
and game results, and turn them on or off in Profile. The choice is saved on
this device. Alerts are received only while the app is open and visible, with
an active internet connection; they are not background or closed-app push
notifications. On iPhone and iPad, add the app to the Home Screen and open it
there to use web notifications. If permission is blocked, change it in the
device or browser settings.
Account options can delete an account and its saved friends, stats, and unplayed turns from this
device so a new account can be created. Back up first if you may want to recover this data.
Deletion does not remove a published name or friend code from online services or other devices.
The [multiplayer architecture proposal](MULTIPLAYER_ARCHITECTURE.md) covers
the proposed online friends experience, and the
[feature checklist](MULTIPLAYER_CHECKLIST.md) provides testing steps. The
Friends screen's “Experiencing issues?” section can check whether the two selected online services respond;
this read-only check does not create an account or send an invitation.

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

Use Node.js 24 and install the pinned dependencies. The browser app is bundled
into `dist/`; serve that directory rather than the unbundled source. If serving
the repository root during development, its landing page redirects to `dist/`
after a build:

```sh
npm ci --ignore-scripts
npm run build
python3 -m http.server 5173 --directory dist
```

For checks:

```sh
node --check app.js
node --check sw.js
npm test
```

For a disposable live test of the selected relays' ephemeral-event routing
and immediate retention, run `npm run check:ephemeral-relays`. The probe
publishes synthetic data and fails if an event is retained. It does not test
device linking or a complete encrypted gift wrap.

The production build copies only public app assets into `dist/`, stamps the
footer with the version from `index.html` and the UTC build time, and generates
a unique offline-cache name for each build. It bundles the browser code and
includes `third-party-licenses.txt` for its dependencies. The displayed time is
localized to the player's device and does not change on reload.

The interface uses self-hosted Literata (headings and tiles) and Figtree (text)
from `fonts/`, both under the SIL Open Font License; see
[`fonts/fonts-license.txt`](fonts/fonts-license.txt). They are cached for
offline play like the other app assets.

## Dictionary

The offline dictionary combines **282,457** lowercase ASCII words of 2-15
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

Definitions for 59,571 playable spellings come from Open English WordNet
(CC BY 4.0), via the pinned
[English Dictionary Open Source dataset](https://github.com/CloudBytes-Academy/English-Dictionary-Open-Source/tree/616351c09edb3e57558f41aa500a3c2e73ad535c/v2).
The offline supplement adds English Wiktionary definitions (CC BY-SA 4.0)
from the pinned [dictpack release](https://github.com/igarashitm/dictpack/releases/tag/v2026.12.05.001),
extracted using [Wiktextract](https://kaikki.org/). Together the datasets
provide exact definitions or related forms for 259,726 playable spellings,
including NURR; the remaining words may have no definition. Related forms
can include alternative spellings and inflections. If neither source has a
match, regular inflections may suggest possible base forms using WordNet's
suffix-detachment rules; these are not guaranteed matches. See
[`data/definitions-license.txt`](data/definitions-license.txt) for attribution
and notices, and [`data/wiktionary-license.txt`](data/wiktionary-license.txt)
for Wiktionary attribution and license. Rebuild the definitions with
`python3 deploy/update-definitions.py` followed by
`python3 deploy/update-wiktionary.py` (network access required).

### Changing the word list

Players verify each other's turns by replaying them, so every game keeps the
word list it started with, identified by the SHA-256 hash in its invitation.
`DICTIONARY_FILES` in [`game-history.mjs`](game-history.mjs) maps each hash to
its file. New games use `data/words.txt`; games started before 0.6.3 use
[`data/words-v1.txt`](data/words-v1.txt). Before releasing a changed
`words.txt`:

1. Copy the released `words.txt` to the next `data/words-vN.txt`, and point
   its existing hash at that file in `DICTIONARY_FILES`.
2. Set `DICTIONARY_HASH` to the new file's hash.
3. Add the archived file to `sw.js` and `deploy/build.mjs`.

Never edit or remove an archived list, or games that use it will stop working.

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
Hosting-policy changes in `deploy/infra.yml` must also be applied to the
CloudFormation stack; the app deployment workflow does not update the stack.
Assets currently have stable filenames, so all use `no-cache` rather than
immutable HTTP caching. The service worker activates after the new offline
shell is fully cached, without waiting for all tabs to close. Open games show
an Update ready / Reload action instead of automatically losing unplayed
letters. Older app versions without that action need one reload after the
new worker activates. Bump the footer version in `index.html` when releasing.
