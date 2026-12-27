export const NOTIFICATION_PREFERENCE = "roof-tiles-notifications-v1";

export function notificationForMessage(message, owner, social, games) {
  if (!(message.recipients ?? [message.recipient]).includes(owner) || message.author === owner) return null;
  if (message.type === "friend-request") {
    const request = social.requests.find(item => item.id === message.id && !item.outgoing
      && item.status === "pending" && !item.responsePending);
    return request ? { title: "New friend request", body: "A player wants to be friends.", tag: message.id } : null;
  }
  if (message.type === "chat") {
    const friend = social.friends.find(item => item.pubkey === message.author);
    if (message.body?.scope === "friend" && message.body.gameId === undefined) {
      return friend ? { title: `Message from ${friend.name}`, body: "Open Roof Tiles to read it.", tag: message.id } : null;
    }
    if (message.body?.scope === "game") {
      const game = games.find(item => item.id === message.body.gameId && item.players.includes(message.author));
      if (game) {
        const name = friend?.name ?? game.state?.players[game.players.indexOf(message.author)]?.name ?? "A player";
        return { title: `Game message from ${name}`, body: "Open Roof Tiles to read it.", tag: message.id };
      }
    }
    return null;
  }
  const game = games.find(item => item.id === message.body?.gameId && item.players.includes(message.author));
  if (!game) return null;
  if (message.type === "game-request" && game.requestId === message.id && game.status === "pending") {
    return { title: "New game request", body: "You’re invited to play Roof Tiles.", tag: message.id };
  }
  if (message.type === "resign" && game.status === "finished" && game.resignation?.ids.includes(message.id)) {
    return { title: "Game finished", body: "A player resigned. Open Roof Tiles to see the result.", tag: message.id };
  }
  if (message.type === "turn" && game.head === message.id && game.status === "finished") {
    return { title: "Game finished", body: "Open Roof Tiles to see the result.", tag: message.id };
  }
  if (((message.type === "turn" && game.head === message.id)
    || (message.type === "game-response" && (game.acceptanceId === message.id
      || game.responses?.some(response => response.id === message.id))))
    && game.status === "active" && game.players[game.state.currentPlayer] === owner) {
    return { title: "Your turn", body: "A game is ready for your next word.", tag: message.id };
  }
  return null;
}
