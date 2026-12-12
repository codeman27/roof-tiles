import { pathToFileURL } from "node:url";
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from "nostr-tools/pure";
import { PROFILE_RELAYS } from "./identity.mjs";

// This tests routing and immediate retention, not the pairing handshake.
export function checkEphemeralRelay(url, { WebSocketImpl = globalThis.WebSocket, timeoutMs = 12000 } = {}) {
  if (!PROFILE_RELAYS.includes(url)) throw new Error("Invalid relay.");
  const author = generateSecretKey();
  const recipient = getPublicKey(generateSecretKey());
  const event = finalizeEvent({
    kind: 21059, created_at: Math.floor(Date.now() / 1000),
    content: "Roof Tiles synthetic relay compatibility test", tags: [["p", recipient]]
  }, author);

  return new Promise((resolve, reject) => {
    let socket;
    try {
      socket = new WebSocketImpl(url);
    } catch (error) {
      reject(new Error("Could not open the connection.", { cause: error }));
      return;
    }

    let finished = false;
    let acknowledged = false;
    let delivered = false;
    let published = false;
    let checkingRetention = false;
    let retained = false;
    const timer = setTimeout(() => finish(new Error("The ephemeral event check timed out.")), timeoutMs);

    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (socket.readyState < 2) socket.close();
      if (error) reject(error);
      else resolve();
    }

    function send(message) {
      try {
        socket.send(JSON.stringify(message));
      } catch (error) {
        finish(new Error("Could not send the relay check.", { cause: error }));
      }
    }

    function checkRetention() {
      if (!acknowledged || !delivered || checkingRetention) return;
      checkingRetention = true;
      send(["CLOSE", "live"]);
      if (!finished) send(["REQ", "retention", { ids: [event.id], kinds: [21059] }]);
    }

    socket.addEventListener("open", () => {
      send(["REQ", "live", { kinds: [21059], "#p": [recipient] }]);
    });
    socket.addEventListener("message", incoming => {
      if (finished) return;
      let message;
      try {
        if (typeof incoming.data !== "string" || incoming.data.length > 262144) throw new Error("Invalid response.");
        message = JSON.parse(incoming.data);
        if (!Array.isArray(message)) throw new Error("Invalid response.");
      } catch (error) {
        finish(new Error("The service sent an invalid response.", { cause: error }));
        return;
      }
      if (message[0] === "EOSE" && message[1] === "live" && !published) {
        published = true;
        send(["EVENT", event]);
      } else if (message[0] === "OK" && message[1] === event.id) {
        if (message[2] !== true) {
          finish(new Error(`The service rejected the event: ${message[3] || "no reason provided"}`));
          return;
        }
        acknowledged = true;
        checkRetention();
      } else if (message[0] === "EVENT" && message[1] === "live"
        && message[2]?.id === event.id && verifyEvent(message[2])) {
        delivered = true;
        checkRetention();
      } else if (message[0] === "EVENT" && message[1] === "retention"
        && message[2]?.id === event.id && verifyEvent(message[2])) {
        retained = true;
      } else if (message[0] === "EOSE" && message[1] === "retention" && checkingRetention) {
        finish(retained ? new Error("The service retained the ephemeral event.") : null);
      } else if (message[0] === "CLOSED" && (message[1] === "live" || message[1] === "retention")) {
        finish(new Error(`The service rejected the subscription: ${message[2] || "no reason provided"}`));
      }
    });
    socket.addEventListener("error", () => finish(new Error("Could not connect.")));
    socket.addEventListener("close", () => finish(new Error("The connection closed before the check finished.")));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = await Promise.allSettled(PROFILE_RELAYS.map(url => checkEphemeralRelay(url)));
  results.forEach((result, index) => {
    console.log(`${PROFILE_RELAYS[index]}: ${result.status === "fulfilled" ? "passed" : result.reason.message}`);
  });
  if (results.some(result => result.status === "rejected")) process.exitCode = 1;
}
