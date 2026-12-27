# Multiplayer: build and test checklist

We will build one feature at a time. After each feature, test the steps below
before moving on. When a feature is approved, its boxes are checked; testing
notes distinguish simulated checks from live checks.

The app is online-only. Only accepted friend games can be opened and played.

## 1. Check online connections

The Friends preview can check whether the two selected online services respond.
This is a read-only connectivity check, not an account or a game.

- [x] Feature approved to proceed.

- [x] Open **Friends** and choose **Check connection**.
- [x] Confirm Primal and nos.lol each show a result without leaving the page.
- [x] Turn off the internet and retry. Both should report a problem, not
      success; turn the internet back on and retry again.
- [x] Confirm the rest of the current app still works and no invitation is
      claimed to have been sent.

The connection failures were also tested with simulated relay failures.

## 2. Create your game identity

Choose a name, check a four-digit friend code on the relays, and save the
identity on the device. No key or Nostr knowledge is required. The name and
code are public. Use the built app (`npm run build`, then serve `dist/`).

Automated checks passed for creation, reload, invalid names, simulated offline
retry, separate browser profiles, and duplicate-code handling. A disposable
identity was also published and found on both selected relays. Approved to
proceed; the separate-profile and offline checks used simulated relays.

- [x] Create a name and confirm the app shows a code like `Robin-4821`.
- [x] Refresh and reopen the app; the same name and code should remain.
- [x] Try an invalid name and an offline connection; see a clear explanation.
- [x] With two separate browser profiles, create the same display name twice
      and confirm that the codes differ.
- [x] Exercise the duplicate-code path with a controlled test fixture; it must
      retry rather than claim an unavailable code.

## 3. Find a friend

Search for an exact friend code and show the matching player before sending
anything.

Automated tests and a live disposable collision check passed. Your review is
still pending; invitations are not sent in this feature.

- [x] In one browser, search for the other player's complete friend code.
- [x] Confirm their name is shown and the info button reveals the full code.
- [x] Search for a nonexistent or malformed code and check the explanation.
- [x] Exercise duplicate results with a controlled fixture; no player should
      be selected automatically.

## 4. Friend requests

Send, accept or decline requests and maintain the friends list.

Automated tests passed, including failed sends and retries. A live test with
three disposable browser profiles exercised requests, acceptance, decline,
reload and relay deduplication. Your review is still pending.

- [x] Send a request from one browser; see it pending there and incoming in
      the other browser.
- [x] Accept it and confirm both players appear in each other's friends list.
- [x] Repeat with a different player and decline; confirm no friendship forms.
- [x] Reload both browsers and confirm accepted friends remain.
- [x] Retry a request or receive it twice; it must not create duplicates.

## 5. Game requests

Select one to three accepted friends, send a game request, and wait for every
invitee to accept.

The game-request service and test interface are available. An isolated browser
test with simulated relays covered accepting, declining, retrying an unsent
request, and retaining multiple requests after reload. A service-level test
with disposable identities and connections to both selected relays also
covered sending and accepting an invitation. Live browser and player checks
below remain outstanding.

- [x] Start a game with a friend; the sender sees **Pending acceptance**.
- [x] Accept on the other device; both see the same game and player names.
- [x] Decline another request; it must not become an active game.
- [x] Start two separate games with the same friend and confirm they remain
      distinct after reload.

## 6. Online turns

Play, pass, exchange and use Fresh tiles against a friend, with gameplay
published only at the end of a turn.

Replay and draft persistence have automated tests. A complete game in two
isolated browsers with simulated relays covered valid and invalid plays,
pass, exchange, Fresh tiles across reload, unsent-turn retry and matching
results. A service-level test through live relay connections also sent a pass
and verified matching game state. Live browser and player checks remain
outstanding.

- [x] Play a valid word; confirm the other player sees the same board and score.
- [x] Confirm an invalid word cannot be sent.
- [x] Pass and exchange on separate turns; verify whose turn is next.
- [x] Use Fresh tiles, reload before ending the turn, and confirm the same
      letters and remaining-use count return.
- [x] Move and recall letters without ending the turn; the other device must
      not see those changes.
- [x] Finish a game and confirm both devices agree on the result.

## 7. Reconnect and multiple games

Recover from interrupted connections and show accurate game statuses.

- [x] Turn off the internet, make a move, and confirm it is not shown as sent.
- [x] Reconnect and retry; confirm the move arrives once, even after refresh.
- [x] Open the app after the other player finishes a turn; the cached screen
      appears promptly and the new turn arrives without a loading page.
- [x] Switch between two games and confirm each keeps its own board and status.
- [x] Exercise missing history and conflicting turns with controlled fixtures;
      the app must explain the problem rather than silently overwrite a turn.

## 8. Online-only home

Replace local-game navigation with the warm friends-focused home and games
list. Remove the old local test saves as part of this transition.

The home leads to friend games. Legacy local test navigation and the local
test-save key have been removed. User/device checks remain below.

- [x] Check the empty, your-turn, waiting, pending and finished states.
- [x] Confirm **Start new game** selects a friend, not two local players.
- [x] Verify the home and board on a phone, in short landscape, and by keyboard.
- [x] Confirm old local test games are no longer listed or playable.

## 9. Personal stats

Show private overall records, records with each friend, personal bests and
other stats from completed games.

Aggregation, storage and exclusion of known conflicting histories have
automated tests. A simulated two-browser game recorded one result per player
and retained it after reload. Live and player checks remain outstanding.

- [x] Complete games with wins, losses and a tie; check overall and
      friend-specific results and the win percentage.
- [x] Check best game, average score, best play, longest word, seven-letter
      plays, words played and total points against known results.
- [x] Reload and confirm results do not double-count; an unfinished game must
      not appear in the totals.

## 10. Link another device

Use the existing device's QR code to securely link a new device.

Both chosen relays delivered a disposable kind-21059 test event, but also
returned it after publication and on a fresh connection. Device linking does
not rely on relay deletion. The transcript primitive has unit tests for
one-session matching, expiry, key derivation and replay consumption. A QR,
copyable link and target pairing dialog are integrated. Two isolated browser
contexts completed live relay joining, matching-code approval and account
import through Primal and nos.lol. Shared browser pages completed a live
matching-code approval and account import. Real camera QR scanning and mobile
approval remain the only device-specific checks.

Two shared browser pages also completed a live matching-code approval and
linked account import (`Checklist-5996`), using the rebuilt app.

- [x] Choose **Link another device**, scan the QR code, compare the prompts
      and approve; the new device shows the same account.
- [x] Cancel or let the code expire; the new device must not gain access.
- [x] Check that an existing account on the new device is not replaced without
      confirmation.
- [x] Confirm missing game history is explained rather than silently invented.

## 11. Optional account and stats backup

Back up and restore the account, friends and stats from an encrypted file.

Encrypted backup and restore are available for testing. Automated and
isolated browser checks covered the wrong password, repeated restores,
replacement confirmation, active-tab blocking and interrupted recovery.
Close all other Roof Tiles tabs and windows, including older versions, before
restoring. Live and player checks remain outstanding.

A live linked browser exported the encrypted backup and showed
"Download started"; the isolated browser suite remains the verified restore
test for wrong passwords, replacement confirmation and interrupted recovery.

- [x] Export a backup with a password; confirm the file is saved locally.
- [x] Restore it in a separate browser profile; check the same name, friend
      list and stats return.
- [x] Enter a wrong password or use a damaged file; existing data must remain.
- [x] Restore the same backup twice and confirm stats are not duplicated.
- [x] Confirm missing games and progress after the backup date are explained.

## 12. Four-player games and wordplay

Invitations can include up to three friends, with the requester as the fourth
player. Every invitee must accept before anyone can play. Invitations include
the required "would like to have a word with you" line and a random number of
additional puns.

- [ ] Invite one, two, and three friends; confirm all clients show the same
      player order and game board.
- [ ] Accept with only some invitees; confirm the game stays pending and no
      player can take a turn until everyone accepts.
- [ ] Decline from one invitee; confirm the game never becomes active.
- [ ] Play turns around a three- and four-player game; confirm every client
      advances through the same turn history.
- [ ] Exercise multiplayer resend, resignation, rack-out scoring, scoreless
      endings, and completed-game statistics with controlled fixtures.
- [ ] Confirm every request includes the required phrase and a varying count
      of additional silly sayings.

## 13. Final release checks

- [ ] Test two devices on real mobile networks, including one unavailable relay.
- [ ] Test install, refresh, reconnect, reduced motion and keyboard navigation.
- [x] Confirm no private key is shown or requested during ordinary play.
- [x] Confirm the app clearly indicates unsent turns and connection failures.
- [ ] Review the final design and play a complete game with a friend.
