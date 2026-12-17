import assert from "node:assert/strict";
import test from "node:test";
import { notificationForMessage } from "./notifications.mjs";

const owner = "me";
const peer = "friend";
const social = { requests: [{ id: "request", status: "pending", outgoing: false }] };
const message = (type, id, body = {}) => ({ type, id, body, author: peer, recipient: owner });
const base = { id: "game", peer, requestId: "invite", players: [owner, peer] };

test("only actionable verified incoming friend and game requests notify", () => {
  assert.equal(notificationForMessage(message("friend-request", "request"), owner, social, []).title, "New friend request");
  assert.equal(notificationForMessage(message("friend-request", "other"), owner, social, []), null);
  const invite = message("game-request", "invite", { gameId: "game" });
  assert.equal(notificationForMessage(invite, owner, social, [{ ...base, status: "pending" }]).title, "New game request");
  assert.equal(notificationForMessage(invite, owner, social, [{ ...base, status: "invalid" }]), null);
  assert.equal(notificationForMessage({ ...invite, author: owner }, owner, social, [{ ...base, status: "pending" }]), null);
});

test("only verified current turns and actual game results notify", () => {
  const turn = message("turn", "turn", { gameId: "game" });
  const active = { ...base, status: "active", head: "turn", state: { currentPlayer: 0 } };
  assert.equal(notificationForMessage(turn, owner, social, [active]).title, "Your turn");
  assert.equal(notificationForMessage(turn, owner, social, [{ ...active, state: { currentPlayer: 1 } }]), null);
  assert.equal(notificationForMessage(turn, owner, social, [{ ...active, head: "different" }]), null);
  assert.equal(notificationForMessage(turn, owner, social, [{ ...active, status: "finished" }]).title, "Game finished");
  const acceptance = message("game-response", "accept", { gameId: "game" });
  assert.equal(notificationForMessage(acceptance, owner, social, [{ ...active, acceptanceId: "accept" }]).title, "Your turn");
  const resignation = message("resign", "resign", { gameId: "game" });
  assert.equal(notificationForMessage(resignation, owner, social,
    [{ ...active, status: "finished", resignation: { ids: ["resign"] } }]).title, "Game finished");
  assert.equal(notificationForMessage(resignation, owner, social,
    [{ ...active, status: "finished", resignation: { ids: ["other"] } }]), null);
});

test("chat notifications work for accepted friends and known games only", () => {
  const withFriend = { ...social, friends: [{ pubkey: peer, name: "Robin" }] };
  const friendMsg = message("chat", "c1", { scope: "friend", text: "Hi", sentAt: 1000 });
  assert.equal(notificationForMessage(friendMsg, owner, withFriend, []).title, "Message from Robin");
  assert.equal(notificationForMessage(friendMsg, owner, { ...social, friends: [] }, []), null);

  const gameMsg = message("chat", "c2", { scope: "game", gameId: "game", text: "Nice!", sentAt: 2000 });
  assert.equal(notificationForMessage(gameMsg, owner, withFriend, [{ ...base, status: "active" }]).title, "Game message from Robin");
  assert.equal(notificationForMessage(gameMsg, owner, withFriend, []), null);
});
