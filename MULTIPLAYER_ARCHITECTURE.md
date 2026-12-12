# Online friends multiplayer: architecture proposal

Status: **proposal for review; not implemented**. This document describes a
friends-only, two-player game using Nostr for communication, while keeping
Nostr terminology out of the normal player experience.

## Goals and decisions to confirm

- Replace pass-and-play as the main experience with online games between
  friends. The installed app may still cache its interface and dictionary,
  but an internet connection is needed to exchange and confirm turns.
- Preserve the warm, unhurried design and make the app comfortable for older
  players and people who benefit from simple, focused interfaces.
- Publish gameplay changes only when a turn ends. Friend requests, game
  requests and acceptance, account setup, device linking, retries, and relay
  authentication are necessary exceptions; they are not per-interaction
  gameplay updates.
- Show cached information immediately and connect in the background. Never
  present stale or unsent progress as confirmed.
- Link devices without an account server or mandatory key backup; discard the old
  pass-and-play test saves when the online-only version ships. Primal and
  nos.lol are the selected initial relays, subject to compatibility checks.

## Current starting point

- [`index.html`](./index.html) and [`app.js`](./app.js) provide local
  pass-and-play, a games list, and a nonfunctional Friends preview.
- [`engine.mjs`](./engine.mjs) stores the board, both players' racks, and
  the ordered bag together. It validates moves with the bundled dictionary,
  supports pass and exchange, and lets a player use Fresh tiles during a turn.
  Shuffles currently default to `Math.random`.
- Local saves, draw-animation progress and Fresh tiles usage are stored in the
  browser. Unplayed placements are currently cleared when letters are hidden.
- [`sw.js`](./sw.js) caches the app shell and dictionary, not multiplayer
  traffic. The current build is a static site with no application server.

## Player experience

### Home and friends

Keep the existing cream, forest-green and clay palette, generous spacing,
friendly type, tile illustration and reduced-motion behavior. Replace the
local-game feature with a prominent **Your games** card:

1. If a game needs attention, show the friend's name, score, **Your turn**,
   and **Continue game**. Otherwise show a calm waiting or empty state.
2. Provide a clear **Start new game** action and a secondary **All games**
   link. Group the list by Your turn, Pending acceptance, Waiting for a friend
   and Finished; include a text status, not color alone.
3. Use a Friends view to find a person by their complete friend code, send a
   friend request, and accept or decline incoming requests. Show incoming and
   outgoing pending requests and a clear, copyable **Your friend code**.
4. To start a game, select an accepted friend, send a game request, and show
   **Pending acceptance** until that friend accepts. The recipient sees the
   request and can accept or decline; only an accepted game can begin. Support
   any number of separate games, including multiple games with the same
   friend. Each has its own game ID, request, status, board and turn history.

Players choose a readable name, for example **Robin**. An app-generated numeric
four-digit suffix forms the friend code, for example **Robin-4821**. Usually
display only **Robin**. An accessible info button next to their name shows and
copies the full code when players need to confirm who it is. Make identical
display names distinguishable in friend and game selection with the info button and an
accessible disambiguating label. An optional advanced identity check can
expose the full public key as an `npub` for unusual ambiguity; normal play
never requires players to understand or use one.

Friend-code lookup needs a searchable public directory; the current sample
code is only a placeholder. See **Friend-code discovery** below for collision
handling and privacy. A name and numeric suffix are not proof of someone's
identity, so encourage players to compare the complete code through another
trusted channel before accepting a request.

Use large touch targets, readable text and contrast, visible keyboard focus,
screen-reader status announcements, and layouts that work in portrait and
short landscape. Keep the primary action and status obvious without a busy
dashboard. Confirm destructive or turn-ending actions in plain language.

### Your stats

Offer a quiet **Your stats** entry in the menu, not another task on the home
screen. Show a short overview first and let players open **With friends** or
**Personal bests** for details. Keep it encouraging rather than competitive:
no public leaderboard, rankings, notifications or pressure to play faster.

Recommended stats for completed online games:

| Stat | What it shows |
| --- | --- |
| Record with each friend | Wins, losses and ties; games played; win percentage; and a win-to-loss ratio. |
| Overall record | Wins, losses and ties across all friends, plus completed games and win percentage. |
| Best game | Highest final score in a game, with the friend and final score. |
| Average game score | Average final score across completed games. |
| Best play | Highest-scoring single turn, showing the word or words and combined turn score. |
| Longest word | Longest word formed, with its length and the game in which it was played. |
| Seven-letter plays | How often the player used all seven tiles in one turn for the 50-point bonus. |
| Words played | Total words formed and number of different spellings, including crossing words. |
| Total points | Points earned across completed games, including final adjustments. |

For example, the record with Robin might read **3 wins · 2 losses · 1 tie**,
**50% wins**, and **3:2 win/loss**. Win percentage is wins divided by all
completed games, including ties; win/loss ratio excludes ties. Show a dash
instead of dividing by zero, and explain the calculation in plain language.
A best play is the combined score of a turn, not the score of one crossing
word; “longest word” counts the full formed word, not just newly placed tiles.
Final game scores include end-of-game rack adjustments. Count all distinct
words formed by a play once per formed word; the unique count is
case-insensitive across the player's completed games. When there is no data,
show an inviting empty state rather than a wall of zeroes.

Stats belong to the game identity behind the chosen name, not to the name
string: people can share a name and a player's name can change. Identify
head-to-head records by the friend's public key internally while showing their
chosen name. Treat stats as private to the player by default; game participants
can still see each other's results within the games they played.

### Optional account and stats backup

Provide **Back up account** under account settings or Your stats, and
**Restore account** on the sign-in screen and in settings. Neither is an
onboarding or normal-turn step. The optional backup is an encrypted local file
protected by a password chosen at export; no account server is needed. It
includes the Nostr private key, the player's name and code, relay
configuration, friend list and completed-game stat summaries. Restoring it
restores that same identity, friend list and backed-up statistics.

Encrypt on-device before writing the file, using reviewed password-based key
derivation and authenticated encryption with fresh salts and nonces. Never
upload the file or log its password or key. Make clear that anyone with both
the file and password can take over the account, and that losing either means
the backup cannot be used. Check the password and file integrity, validate
the restored key against the recorded public identity, and report errors
without changing existing data. If a different account already exists on the
device, explain and confirm replacement before changing it.

The file is a snapshot: later stats are not included until another backup is
made. Game histories and active games are not guaranteed by this backup;
fetch available events from the configured relays and clearly show any
missing history. It does not restore uncommitted turns.

Keep per-game summary records with stable game IDs, rather than only totals.
When restoring into the same account, merge records by game ID so restoring
twice or later receiving the same game from a relay does not double-count it.
Show and resolve conflicting records instead of silently overwriting them.
A local backup is user-controlled and is not proof of an independently
verified competitive record.

### Stats calculation and sync

- Derive the summaries from validated completed-game histories and the final
  score; ignore pending requests, unfinished games, failed sends and drafts.
  Update once per completed game after the terminal turn is validated and,
  for an outgoing terminal turn, meets the existing sent criteria.
- A known fork or incomplete history cannot silently count as a complete
  result. Preserve its data, flag the stats as incomplete and recalculate
  when the game is resolved. Relays cannot guarantee that an unseen fork or
  deleted history will be detected.
- Persist game summaries and recompute aggregates idempotently by game ID.
  New devices may reconstruct available stats from retained game histories;
  indicate when earlier history is missing. A manually restored backup can
  fill gaps without requiring private gameplay data to become public.
- No extra Nostr stats events or per-move sync: use the existing committed
  turns and local summaries. Backup and restore are explicit local file
  operations. Validate game summaries, version the backup format, and test
  ties, final score adjustments, repeated imports, incomplete histories,
  incorrect passwords, damaged files, account replacement and multiple games
  with the same friend.

### Board and connection states

Remove the pass-the-device handoff for online games. Show the player's own rack
only in the interface, the other player's name and score, and whose turn it is.
Preserve move previews, word lookup, undo, tile animation, and accessibility
behaviors. Fresh tiles stays available during the player's turn.

- **Connecting / checking for updates:** render the cached board and a small,
  nonblocking status. Do not enable turn submission until the applicable
  freshness checks below complete.
- **Your turn:** allow local tile placement and word previews without waiting
  for the network.
- **Sending:** immediately show the locally committed board and a visible
  “Sending turn…” status. Lock further turns in that game while sending.
- **Sent:** at least one recipient relay accepted the turn and the sender's
  recovery copy was accepted by at least one sender relay. Say “Turn sent”,
  not “Your friend received it.” Continue replication in the background.
- **Waiting:** show “Waiting for [name]” after sending; incoming turns update
  the existing screen without a full-page loading screen.
- **Offline / failed:** show the cached board and an actionable “Not sent —
  reconnect to retry” or the specific rejection. Do not claim a turn was
  sent or silently discard it. It is acceptable to prepare a move offline
  against a known state, but submission requires the freshness check and a
  local durable save first.
- **Conflict or incomplete history:** preserve drafts and pending turns,
  explain that the game needs attention, and block further commits until
  resolved. Do not silently overwrite a branch.

Do not introduce a mandatory startup spinner. Only block the action that
actually needs a verified state, dictionary, signer, or network. Initial
installation, an empty account and recovery can require a short inline
loading state; don't promise instantaneous first use.

## Identity, friends and trust

Recommend a game-specific Nostr keypair generated on-device using a
cryptographically secure random source. Players choose a display name; normal
screens do not expose keys or require knowledge of Nostr. The private key must
never be sent unencrypted, included in a QR code or invitation, logged, or put
in a URL. An explicitly approved device link may transfer it encrypted through
relays, as described below. Use reviewed cryptography rather than implementing
it ourselves.

Browser storage is not a secure vault: scripts running in the origin, a
compromised device, or storage loss can expose or lose keys and cached games.
An optional external signer could reduce key exposure, but mobile availability
and NIP-44 support vary. [NIP-07](https://github.com/nostr-protocol/nips/blob/master/07.md)
only makes its NIP-44 methods optional.

### Link another device

Create the game identity automatically on the first device. The normal
experience should not ask the player to save or understand a private key.
For another device, use an explicit **Link another device** flow:

1. On the existing device, choose **Link another device** to display a
   short-lived QR code. On the new device, scan it with the camera and open
   the game link. Both devices must be online and open during pairing.
2. Show a short matching confirmation on both screens and ask the player to
   approve the new device on the existing one. Allow cancellation and timeout
   with a clear retry; never automatically approve a scan.
3. Transfer the existing identity privately, then show the player's name and
   restore available friends and games in the background. Do not send the
   player through username creation again. Don't replace an identity already
   on the new device without explaining and confirming the replacement.

The QR contains **no private key**: it bootstraps a short-lived pairing
session with public session information. The two devices exchange fresh
ephemeral public keys through the chosen relays, authenticate the session and
bind the user-visible confirmation to that exchange. Only after explicit
approval does the original device encrypt the existing private key to the new
device; the relays carry ciphertext and never receive the plaintext.

The pairing implementation in `pairing.mjs` defines the first transcript
primitive:

1. The original device creates a five-minute offer with a CSPRNG session ID,
   CSPRNG nonces, account public key and fresh ephemeral public key.
2. The new device verifies expiry and creates its own fresh ephemeral key and
   nonce. It publishes a signed join addressed to the original device.
3. Both devices verify the signed join and build the same canonical transcript
   containing protocol version, session ID, expiry, account public key and
   both ephemeral keys and nonces. Both derive a six-digit matching code from
   the SHA-256 transcript hash.
4. The original device signs an approval event with the account key only after
   the displayed codes match and the original player approves. The encrypted
   payload is NIP-44 ciphertext from the original ephemeral key to the target
   ephemeral key and includes the transcript hash, session ID, expiry and
   account snapshot.
5. The target verifies the approval signature, recipient ephemeral key, session
   ID, expiry and transcript hash before decrypting. It derives the expected
   account public key from the received secret and marks the session consumed
   before import.

Use short expiration, single-use sessions and replay protection; erase
temporary keys after success, cancellation or timeout.
Never put private keys or session secrets in URLs, and redact pairing links
from logs and analytics. A link alone must not authorize the transfer.
The user confirmation helps prevent accidentally authorizing someone who
photographs the QR or races to connect; implement and security-review the
precise handshake before release.

The QR can open the installed app or website on the new device via the
device's usual camera; provide a copyable, high-entropy pairing link as an
accessible fallback. Any in-app camera scanner needs permission and HTTPS,
and must not rely solely on browser `BarcodeDetector` support. Test both iOS
and Android. Device-link messages are an explicit exception to the gameplay
turn-only write rule. Prefer ephemeral NIP-59 events for this live exchange,
but first test their actual support on both selected relays; do not assume the
earlier persistent-event probe covered them.

The repeatable `npm run check:ephemeral-relays` probe sends a disposable,
signed kind-21059 event and tests live delivery and immediate retrieval.
Primal and nos.lol both accepted and delivered the test event, but both also
returned it by ID afterward; a separate fresh connection still found it after
three seconds. This does not test a complete NIP-59 envelope or establish how
long the relays retain events. Do not rely on ephemeral events being erased
for pairing security. A reviewed handshake, encrypted transfer, expiry and
replay protection remain required before device linking can be released.

Linking copies the identity, not necessarily every friend, game or statistic:
restoring those depends on relay addresses and retained encrypted events.
Public relays can delete history, and uncommitted drafts and Fresh tiles are
local. Show an honest incomplete-history state if needed. Avoid playing the
same game on both devices at once; a stale second device can create a
conflict. Without an account backup or a working linked device, the identity
cannot be recovered: the player starts a new account and must add friends
again. This is an accepted tradeoff for the simple, throwaway-account experience.

**Decision for the initial scope: trusted friends, not cheating-resistant play.**
The existing engine requires both racks and the ordered bag in each replicated
state. Encrypting that state protects it from relays and outsiders, but **either
player can inspect the opponent's rack and future draws**, manipulate their
client, or choose favorable randomness. The interface hides the other rack
only from casual view; it is not a security boundary. Do not describe this as
private racks or competitive/fair play. This is a material product decision,
not an implementation detail.

Actually hiding racks from the other player while ensuring fair draws requires
a different protocol and substantially more complexity: for example, a
trusted game service, or a separately designed and reviewed cryptographic
two-party shuffle/draw protocol. Such designs may require extra interaction
and don't fit the existing client-only, turn-end-only model as a simple
addition. A shared seed, client-side encryption, or omitting the rack from the
UI does **not** solve it. For now, keep tiles hidden in ordinary UI only;
encrypt game messages from outsiders and defer stronger protection.

### Friend-code discovery

The app must map a complete human-readable friend code to a public key and
inbox relays before it can send a request. **Decision: use only Nostr relays
for discovery**, not a separate registry. Publish a minimal signed, searchable
directory record on selected Nostr relays and search by
the **exact complete code**, including numbers. The public record would
contain the name, code, public key and inbox relay hints; it would not expose
the friends list, game state or requests. Publishing a directory record is an
account-setup exception to the turn-only gameplay write rule. Design a
versioned app-specific event and indexed tag, validate signatures and schema,
and verify actual relay indexing and retention before choosing this approach.

The identity feature uses addressable kind `39999` with the `d` tag
`roof-tiles-profile-v1` and an exact, case-normalized `t` tag prefixed
`roof-tiles-profile:`. A disposable event was accepted and returned by both
selected relays in an initial probe; this does not establish long-term
retention or guarantee code uniqueness.

Friend search queries both relays, validates the signed directory records,
and deduplicates results by public key. If either query fails, it asks the
player to retry instead of presenting an incomplete result as unique. A code
collision shows every match without choosing one; the player can compare a
verification key shared through a trusted channel. Search sends no request.

#### Choosing and checking a code

1. Normalize the chosen name consistently for lookup while preserving the
   player's preferred display spelling. Generate a uniformly random numeric
   suffix on-device with a CSPRNG, including leading zeroes.
2. Before completing username creation, query the agreed discovery relays
   concurrently for the exact normalized name and four-digit suffix. If any
   valid record uses the code, generate another suffix and check again, with
   bounded retries and a clear error if exhausted. Reusing the chosen name is
   fine; the check concerns the complete code. Publish the signed record to
   the discovery relays and show success only after a relay accepts it. If no
   relay completes the lookup, show that the code could not be checked and
   offer retry; do not report it as available.
3. This check is best effort, **not an atomic reservation**. Relays can be
   unavailable, stale or inconsistent, and two people can register
   simultaneously. A malicious user can deliberately copy any public code.
   Never assume uniqueness or change an established user's code silently.
   Existing friendships remain bound to keys, not names or codes.

#### If codes collide

If a lookup returns multiple valid public keys for the same complete code,
show that there is more than one match; do not automatically select one or
send a request. Offer an optional advanced verification action: the friend
copies their complete `npub` from their own info screen and shares it through
a trusted channel. Compare the full public key, then select that exact match.
If it matches none of the results, or the directory query is incomplete,
explain the problem and allow a retry rather than guessing. A copied code alone
cannot disambiguate deliberate impersonation, even if only one result happens
to be visible. Rate-limit and bound lookups and incoming requests; allow users
to decline and block unwanted requests.

#### Four versus six digits

Only players with the **same normalized chosen name** compete for the same
suffixes. For illustration, assuming uniform independent random suffixes and
**no prior relay check**, the probability that at least one pair among players
with that name shares a suffix is:

| Players with same name | Four digits (10,000 suffixes) | Six digits (1,000,000 suffixes) |
| ---: | ---: | ---: |
| 10 | 0.45% | 0.0045% |
| 100 | 39.1% | 0.49% |
| 1,000 | over 99.9% | 39.3% |

These are group-wide birthday probabilities, not the chance that one specific
new player's first choice collides. For a new player after 100 independent
same-name registrations, that chance is about 1% with four digits and 0.01%
with six. Checking relays and retrying lowers accidental collisions among
visible records, but cannot eliminate concurrent, hidden or malicious ones.

**Decision:** use four digits, check the candidate before account creation,
and keep the collision flow above. The suffixes `0000` through `9999` provide
10,000 combinations for each normalized name. Six digits remain a possible
future change if observed collision or abuse rates justify it; changing an
existing code would require an explicit migration, not a silent update.

## Transport and event model

### Protocol choice

Use persistent Nostr events and WebSocket subscriptions ([NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md)).
Recommend an **application-specific protocol** using
[NIP-59](https://github.com/nostr-protocol/nips/blob/master/59.md) gift wraps
and [NIP-44](https://github.com/nostr-protocol/nips/blob/master/44.md)
encryption. This is not a claim of NIP-17 messaging interoperability; NIP-17
has its own inbox-discovery and publishing rules. Specify and version the
application rumor schema before coding.

For each logical message create one unsigned rumor with a stable computed ID,
then create a sender-signed kind-13 seal and an independently encrypted,
signed kind-1059 wrapper for **each recipient**: the friend and the sender
(for recovery on another device). Publish each wrapper only to its recipient's
agreed inbox relays. Use fresh wrapper keys and the NIP-59 timestamp guidance.
Retries send the exact saved wrapper bytes, not a newly created event. The
same recipient wrapper can be sent to multiple relays. The rumor ID, not the
different wrapper IDs, identifies a logical update across copies.

Validate outer event IDs and signatures before decryption; validate the seal
signature, bind the seal signer to the rumor author and expected participant,
check the recipient, schema, size and protocol version, and reject malformed
or unauthorized data. Bound payload and inbox processing to resist spam.
Gift wrapping reduces exposed metadata, but relays still see recipient tags,
network addresses, ciphertext sizes and traffic; it is not guaranteed
anonymous or forward-secret. Relay retention is not guaranteed.

### Friend requests and game setup

1. A searches for B's complete friend code. Validate the matching directory
   record and display B's chosen name and full code for confirmation. A sends
   an encrypted friend request with a unique request ID, A's identity and
   inbox relays; B sees A's name and can accept or decline.
2. B's encrypted acceptance references the request and identifies B. Both
   clients add the key-bound friendship after validating the corresponding
   message; an outgoing request stays pending until acceptance arrives.
   Deduplicate retries, reconcile simultaneous requests without duplicate
   friend entries, and surface declined or undeliverable requests. Persist
   friendship and request history, including encrypted self-copies, so an
   identity backup and retained relay events can recover the list.
3. A chooses **Start new game**, selects accepted friend B, and sends an
   encrypted game request with a fresh random game ID and initial state,
   participants, player order, rules/dictionary versions and inbox relays.
   This initial state is generated once and included in the request so B
   doesn't have to wait for A to come back online after accepting. The game
   remains **Pending acceptance** and neither player may play yet. If sending
   fails, distinguish **Not sent** from a request awaiting acceptance.
4. B can accept or decline each game request independently. An acceptance
   references the exact game request and initial-state hash. After saving and
   sending the acceptance, B enters the game; A starts it on receiving the
   valid acceptance. The initial state's designated player takes the first
   turn. If that player is B, B must not submit a turn until acceptance has
   been accepted by A's inbox relay and B's recovery relay. The acceptance
   is the parent for the first turn, so an early or reordered turn waits for
   the missing acceptance rather than starting an unaccepted game.
5. Each request and acceptance has a stable logical ID and separate sender
   recovery copy. Persist outboxes before sending, retry the same wrappers,
   and make duplicate, declined and out-of-order messages idempotent.
   Use separate IDs for separate games even between the same two players.
   Validate relay hints as untrusted `wss:` URLs, limit their number and prompt
   before connecting to nonapproved hosts. Requests do not expire automatically
   by default. Specify cancellation and its race with acceptance before
   implementation; neither should silently erase an active game.

Friendship and game setup messages are explicit exceptions to turn-end-only
gameplay writes. No presence, typing, live-drag, read receipt or periodic
heartbeat events are published.

### Turn message and validation

Each completed play, pass or exchange is one **logical** turn commit:

```text
protocol version, game ID, participants, rules/dictionary version,
turn number, previous logical message ID, action transcript,
resulting complete state, resulting state hash
```

The action transcript includes placements and blank choices, exchange indices,
and any Fresh tiles use before the final action. Record the shuffle outcomes
or equivalent deterministic random input needed to replay Fresh tiles and
exchange exactly. Generate new game and shuffle randomness with a CSPRNG;
this avoids predictable accidental draws, not a malicious player's choice of
draws. Define canonical serialization and hashing, bounds and a test vector
before implementation.

The receiver checks the author is the expected player for that turn, the
previous ID and turn number match, the rules and dictionary versions match,
and the transcript replays against the prior state to the exact resulting
state and hash. Validate tile conservation, score, board, rack, bag, Fresh
tiles limits and end-of-game conditions; `isValidState` alone does not prove a
transition is legal. Reject invalid or unsupported events visibly, without
advancing. Pin the dictionary content hash and rules version per game; an
incompatible app must offer an update rather than guess.

Fresh tiles modifies the local working state before a turn ends, so persist it
atomically with its transcript and draw-animation progress **before showing
the new letters**. Reloading on the same device resumes that exact draw and
remaining use count. Don't publish Fresh tiles on its own. As a result, a
device lost before turn end cannot restore that uncommitted redraw, and a
second device cannot see it. Until the turn is committed, use only one device
per game; a stale second device can create a conflict. Storage clearing or a
modified client can defeat local safeguards.

On commit, atomically persist the post-turn state, logical ID, both exact
wrapper events, delivery status and outbox before publishing. If persistence
fails, show the error and do not send or advance. Restart resumes pending
sends without drawing or scoring again. Remove an outbox item only after the
configured delivery conditions are met; retain local history needed for
recovery and validation.

## Relay selection, sync and recovery

**Selected initial relays:** `wss://relay.primal.net` and `wss://nos.lol`.
Use both for discovery and game-message replication, rather than relying on
either one alone. On 2026-12-11, their NIP-11 documents were reachable from
the development environment but did not advertise NIP-59. Advertising is
neither proof of support nor proof of non-support. The HTTP checks alone are
not a latency or uptime benchmark; the separate gift-wrap probe follows.

#### Initial compatibility probe

On 2026-12-11 at approximately 17:32 UTC, one disposable SDK-created
kind-1059 gift wrap per relay was tested concurrently from this development
machine. Each used newly generated test keys, contained no user data, and
requested expiration after one hour. The test measured connection, acceptance
and live delivery, then reconnected and queried the same event:

| Candidate | Connect | Publish acceptance | Live delivery | Found after reconnect |
| --- | ---: | ---: | ---: | --- |
| Primal | 926 ms | 213 ms | 213 ms | Yes |
| Damus | HTTP 503 | Not tested | Not tested | Not tested |
| nos.lol | 5,778 ms | 204 ms | 275 ms | Yes |

This is one sample from one location, not an uptime or speed ranking. A
positive acceptance and immediate retrieval do not prove long-term retention,
expiration enforcement, recipient-only access or future availability. The
test did not check directory indexing. Primal looks worth further testing;
nos.lol also worked. Damus is not a selected default.

Before release, test the selected relays from representative player regions
and mobile networks, including WebSocket connect and publish-to-subscription
latency, kind-1059 acceptance and retrieval after reconnect, directory search,
retention, payload limits, authentication, rate limits and downtime. Compare
p50/p95 latency and sustained availability over a defined observation period.
If either relay cannot meet the requirements, revisit the selection rather
than silently substituting an untested endpoint. Keep the relay list
configurable and versioned.

- Maintain one socket per selected relay and a bounded inbox subscription,
  shared across games. Subscribe on launch/foreground; process live events
  rather than polling. Reconnect with exponential backoff and jitter; respect
  relay rejections and rate limits. Suspend unnecessary connections in the
  background, since mobile browsers can terminate them anyway.
- Send each recipient's wrapper concurrently to that recipient's agreed
  relays. Count explicit positive NIP-01 `OK` responses separately per
  recipient and relay; one positive result is acceptance, not delivery,
  indefinite storage or proof of replication. A retry or duplicate response
  must not apply a turn twice. If a relay requires NIP-42 authentication,
  sign its challenge where supported and retry; surface denial.
- On reopening, immediately render local state, then catch up from all
  available inbox relays. Because wrapper timestamps are intentionally
  randomized and relay storage may be incomplete, don't use a strict
  last-seen timestamp as a completeness guarantee. Query with sufficient
  overlap and pagination/backfill, deduplicate wrappers and logical IDs, and
  retrieve missing ancestors before applying later turns. An `EOSE` means
  that relay finished its current query, not that all history exists.
- Require a completed catch-up from at least one reachable agreed inbox relay
  and no known missing ancestor or pending conflicting local commit before
  enabling a new turn. Even then, another relay/device can hold an unseen
  branch: this is a best-effort freshness check, not consensus.
- Two valid successors to the same parent are a **fork**. Preserve both,
  stop the game, and show a recoverable conflict; never resolve by timestamps
  or silently choose the first event. A user-assisted resolution protocol,
  including authorization and an explicit resolution message, remains to be
  specified before multi-device play is supported. It would be another
  non-turn write exception.
- A linked device needs the same identity, inbox relay knowledge and complete
  retained events, including self-copies. Device linking does not restore
  events deleted by relays or uncommitted drafts. Surface missing history
  rather than inventing state; do not promise complete cross-device recovery.

### Write budget

One completed turn produces one logical update, normally **two persistent
wrapper events** (friend and sender), each replicated to the recipient's
chosen relays. For example, two relays per recipient means up to four initial
event publications, plus retries or relay authentication. This is not one
physical network write. Tile movement, previews, redraws and animation cause
zero gameplay publications. Friend requests, game requests and their
acceptances or declines, device linking, conflict resolution, and
identity/relay setup are separate exceptions.

## Existing games and rollout

Do not convert local games into online games: they were for testing and have
no authenticated participants or shared history. **Decision:** delete the
existing local game saves as part of the online-only rollout; no archive or
migration is needed. This is a future implementation step, not a deletion
performed by this document. Keep offline asset caching, but revise all
“offline play” and local-game wording when multiplayer ships.

Suggested implementation gates:

1. **Design the experience:** small-screen home, friend-request, game-request,
   device-linking, stats and optional backup, empty, waiting, your-turn, failed
   and accessibility states.
2. **Protocol spike:** validate library and relay compatibility using test
   identities; test friend-code discovery, two-way encrypted requests, game
   acceptance, turn delivery and device linking before integrating with the board.
   No production promises based on a single probe.
3. **Engine and storage:** versioned transition replay, deterministic shuffle
   transcripts, durable outbox and Fresh tiles recovery; delete old test saves
   during the online-only transition.
4. **Friends, online board and stats:** friend search and requests, multiple
   independently accepted games, progressive loading, local drafts, turn sync,
   personal stats and optional backup, and explicit error/retry states.
5. **Release verification:** two devices and multiple browsers; reconnect,
   restart mid-redraw and mid-send, duplicate/out-of-order/missing events,
   rejection, duplicate names and codes, simultaneous friend requests,
   multiple games with one friend, relay outage, fork, device linking and identity loss,
   dictionary mismatch, final scoring, storage failure, accessibility and
   reduced motion.

Measure home render, time to usable cached board, catch-up completion, and
turn acceptance latency separately on representative devices and networks.
Set budgets from a baseline before launch; never trade a truthful sync state
for an optimistic speed metric.

## References

- [NIP-01: basic protocol and relay acknowledgements](https://github.com/nostr-protocol/nips/blob/master/01.md)
- [NIP-11: relay information](https://github.com/nostr-protocol/nips/blob/master/11.md)
- [NIP-17: private messages and inbox relay rules](https://github.com/nostr-protocol/nips/blob/master/17.md)
- [NIP-42: relay authentication](https://github.com/nostr-protocol/nips/blob/master/42.md)
- [NIP-44: encryption and limitations](https://github.com/nostr-protocol/nips/blob/master/44.md)
- [NIP-59: gift wrapping](https://github.com/nostr-protocol/nips/blob/master/59.md)
- [Camera access requirements](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
- [BarcodeDetector browser support](https://developer.mozilla.org/en-US/docs/Web/API/BarcodeDetector)
