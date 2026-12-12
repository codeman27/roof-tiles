export function checkRelay(url, { WebSocketImpl = globalThis.WebSocket, timeoutMs = 12000 } = {}) {
  return new Promise((resolve, reject) => {
    let socket;
    try {
      socket = new WebSocketImpl(url);
    } catch (error) {
      reject(new Error("Could not open the connection.", { cause: error }));
      return;
    }

    let finished = false;
    const timer = setTimeout(() => finish(new Error("Connection timed out.")), timeoutMs);

    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (socket.readyState < 2) socket.close();
      if (error) reject(error);
      else resolve();
    }

    socket.addEventListener("open", () => {
      if (finished) return;
      try {
        socket.send(JSON.stringify(["REQ", "roof-tiles-check", {
          ids: ["0".repeat(64)], kinds: [1059], limit: 0
        }]));
      } catch (error) {
        finish(new Error("Could not check the connection.", { cause: error }));
      }
    });
    socket.addEventListener("message", event => {
      if (finished) return;
      let message;
      try {
        message = JSON.parse(event.data);
      } catch (error) {
        finish(new Error("The service sent an invalid response.", { cause: error }));
        return;
      }
      if (!Array.isArray(message) || message[1] !== "roof-tiles-check") return;
      if (message[0] === "EOSE") finish();
      if (message[0] === "CLOSED") finish(new Error(`The check was rejected: ${message[2] || "no reason provided"}`));
    });
    socket.addEventListener("error", () => finish(new Error("Could not connect.")));
    socket.addEventListener("close", () => finish(new Error("The connection closed before the check finished.")));
  });
}
