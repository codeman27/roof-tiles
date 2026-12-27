import test from "node:test";
import assert from "node:assert/strict";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import {
  countUnread, deriveChats, makeChatBody, markThreadSeen, MAX_CHAT_LENGTH,
  normalizeChatText, readChatSeen, threadKey
} from "./chat.mjs";
import { createMessage, openMessage } from "./messaging.mjs";

function memoryStorage() {
  const data = new Map();
  return {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: key => { data.delete(key); }
  };
}

test("normalizeChatText and makeChatBody validate text and separate friend vs game scopes", () => {
  assert.equal(normalizeChatText("  Hello\r\nworld!  "), "Hello\nworld!");
  assert.throws(() => normalizeChatText("   \n\t  "), /Enter a message/);
  assert.throws(() => normalizeChatText("a".repeat(MAX_CHAT_LENGTH + 1)), /up to 1000/);

  const friendBody = makeChatBody("Hey there", { sentAt: 1700000001000 });
  assert.deepEqual(friendBody, { scope: "friend", text: "Hey there", sentAt: 1700000001000 });

  const gameId = "a".repeat(32);
  const gameBody = makeChatBody("Nice word!", { gameId, sentAt: 1700000002000 });
  assert.deepEqual(gameBody, { scope: "game", gameId, text: "Nice word!", sentAt: 1700000002000 });

  assert.throws(() => makeChatBody("Hi", { gameId: "not-a-game-id" }), /valid game/);
});

test("deriveChats keeps friend threads and per-game threads completely separate", () => {
  const aliceSecret = generateSecretKey();
  const bobSecret = generateSecretKey();
  const carolSecret = generateSecretKey();
  const alice = getPublicKey(aliceSecret);
  const bob = getPublicKey(bobSecret);
  const carol = getPublicKey(carolSecret);
  const game1 = "1".repeat(32);
  const game2 = "2".repeat(32);
  const unknownGame = "9".repeat(32);

  const mFriend1 = openMessage(createMessage(aliceSecret, bob, "chat",
    makeChatBody("Direct hello", { sentAt: 1000 })).wrappers.sender, aliceSecret);
  const mFriend2 = openMessage(createMessage(bobSecret, alice, "chat",
    makeChatBody("Direct reply", { sentAt: 2000 })).wrappers.recipient, aliceSecret);
  const mGame1 = openMessage(createMessage(aliceSecret, bob, "chat",
    makeChatBody("Game 1 chatter", { gameId: game1, sentAt: 1500 })).wrappers.sender, aliceSecret);
  const mGame2 = openMessage(createMessage(bobSecret, alice, "chat",
    makeChatBody("Game 2 chatter", { gameId: game2, sentAt: 2500 })).wrappers.recipient, aliceSecret);
  const mUnknownGame = openMessage(createMessage(bobSecret, alice, "chat",
    makeChatBody("Unknown game", { gameId: unknownGame, sentAt: 3000 })).wrappers.recipient, aliceSecret);
  const mStranger = openMessage(createMessage(carolSecret, alice, "chat",
    makeChatBody("Not a friend", { sentAt: 3500 })).wrappers.recipient, aliceSecret);

  const delivery = new Map([[mFriend1.id, "sent"], [mGame1.id, "not-sent"]]);
  const chats = deriveChats(
    [mFriend2, mGame2, mFriend1, mFriend1, mGame1, mUnknownGame, mStranger],
    alice,
    new Set([bob]),
    new Map([[game1, bob], [game2, bob]]),
    delivery
  );

  assert.deepEqual(
    chats.friends.get(bob).map(m => [m.text, m.outgoing, m.delivery]),
    [["Direct hello", true, "sent"], ["Direct reply", false, null]]
  );
  assert.deepEqual(
    chats.games.get(game1).map(m => [m.text, m.outgoing, m.delivery]),
    [["Game 1 chatter", true, "not-sent"]]
  );
  assert.deepEqual(
    chats.games.get(game2).map(m => [m.text, m.outgoing, m.delivery]),
    [["Game 2 chatter", false, null]]
  );
  assert.equal(chats.games.has(unknownGame), false);
  assert.equal(chats.friends.has(carol), false);
});

test("game chat broadcasts to all verified participants, including non-friends", () => {
  const secrets = [generateSecretKey(), generateSecretKey(), generateSecretKey()];
  const players = secrets.map(getPublicKey);
  const gameId = "a".repeat(32);
  const message = createMessage(secrets[0], players.slice(1), "chat",
    makeChatBody("A word to everyone", { gameId, sentAt: 3000 }));
  const incoming = openMessage(message.wrappers.recipientEvents[1], secrets[2]);
  const chats = deriveChats([incoming], players[2], new Set([players[0]]),
    new Map([[gameId, players]]));
  assert.deepEqual(chats.games.get(gameId).map(entry => [entry.text, entry.peer]), [
    ["A word to everyone", players[0]]
  ]);
});

test("unread counts track friend and game threads independently and survive clock skew", () => {
  const storage = memoryStorage();
  const alice = getPublicKey(generateSecretKey());
  const bob = getPublicKey(generateSecretKey());
  const game1 = "a".repeat(32);
  const id1 = "1".repeat(64);
  const id2 = "2".repeat(64);
  const id3 = "3".repeat(64);

  const friendMessages = [
    { id: id1, outgoing: true, sentAt: 2000 },
    { id: id2, outgoing: false, sentAt: 1000 }
  ];
  const gameMessages = [
    { id: id3, outgoing: false, sentAt: 500 }
  ];

  const friendKey = threadKey({ peer: bob });
  const gameKey = threadKey({ peer: bob, gameId: game1 });

  assert.equal(countUnread(friendMessages, readChatSeen(alice, storage).get(friendKey)), 1);
  assert.equal(countUnread(gameMessages, readChatSeen(alice, storage).get(gameKey)), 1);

  assert.equal(markThreadSeen(alice, friendKey, [id2], storage), true);
  assert.equal(markThreadSeen(alice, friendKey, [id2], storage), false);

  const seen = readChatSeen(alice, storage);
  assert.equal(countUnread(friendMessages, seen.get(friendKey)), 0);
  assert.equal(countUnread(gameMessages, seen.get(gameKey)), 1);
});
