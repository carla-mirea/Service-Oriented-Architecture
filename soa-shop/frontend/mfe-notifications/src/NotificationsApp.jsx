import React, { useEffect, useState } from "react";
import { io } from "socket.io-client";

const COLORS = {
  OrderCreated: "#7a5300",
  OrderConfirmed: "#145c2e",
  OrderRejected: "#8a1c12",
  InvoiceGenerated: "#1f4fa3",
};

const styles = {
  status: { display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "#57606a", marginBottom: 12 },
  dot: (on) => ({ width: 9, height: 9, borderRadius: "50%", background: on ? "#2da44e" : "#cf222e" }),
  list: { listStyle: "none", margin: 0, padding: 0, maxHeight: 420, overflowY: "auto" },
  item: { padding: "8px 0", borderBottom: "1px solid #f0f2f4", fontSize: 14 },
  time: { fontSize: 11, color: "#8c959f", marginRight: 6 },
  empty: { fontSize: 14, color: "#57606a" },
};

export default function NotificationsApp({ token }) {
  const [connected, setConnected] = useState(false);
  const [gateway, setGateway] = useState("");
  const [error, setError] = useState("");
  const [items, setItems] = useState([]);

  useEffect(() => {
    if (!token) return;

    // One WebSocket to the server, authenticated with the JWT.
    // nginx sends it to one of the gateways; thanks to Redis, messages reach us
    // no matter which gateway produced them.
    const socket = io({ auth: { token }, transports: ["websocket"] });

    socket.on("connect", () => {
      setConnected(true);
      setError("");
    });
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", (err) => setError(`Connection failed: ${err.message}`));
    socket.on("welcome", (info) => setGateway(info.gateway));

    socket.on("notification", (n) => {
      setItems((list) => [n, ...list].slice(0, 30));
      // Tell the other micro frontends (orders) that something changed.
      window.dispatchEvent(new CustomEvent("mfe:order-updated", { detail: n }));
    });

    return () => socket.disconnect();
  }, [token]);

  return (
    <div>
      <div style={styles.status}>
        <span style={styles.dot(connected)} />
        {connected ? `Connected via WebSocket to ${gateway || "..."}` : "Disconnected"}
      </div>
      {error && <div style={{ ...styles.empty, color: "#b42318" }}>{error}</div>}
      {items.length === 0 ? (
        <div style={styles.empty}>No notifications yet. Place an order!</div>
      ) : (
        <ul style={styles.list}>
          {items.map((n, i) => (
            <li key={`${n.sentAt}-${i}`} style={styles.item}>
              <span style={styles.time}>{new Date(n.sentAt).toLocaleTimeString()}</span>
              <span style={{ color: COLORS[n.type] || "inherit" }}>{n.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
