import React, { useCallback, useEffect, useState } from "react";

const STATUS_COLORS = {
  PENDING: { background: "#fff4d6", color: "#7a5300" },
  CONFIRMED: { background: "#dcf5e3", color: "#145c2e" },
  REJECTED: { background: "#fde3e1", color: "#8a1c12" },
};

const styles = {
  form: { display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 },
  input: {
    font: "inherit",
    padding: "7px 10px",
    border: "1px solid #c9ced6",
    borderRadius: 6,
  },
  button: {
    font: "inherit",
    padding: "7px 14px",
    borderRadius: 6,
    border: "1px solid #1f2a44",
    background: "#1f2a44",
    color: "#fff",
    cursor: "pointer",
  },
  table: { width: "100%", borderCollapse: "collapse", fontSize: 14 },
  th: {
    textAlign: "left",
    padding: "6px 4px",
    borderBottom: "1px solid #e1e4e8",
    color: "#57606a",
    fontWeight: 500,
  },
  td: { padding: "7px 4px", borderBottom: "1px solid #f0f2f4" },
  badge: {
    padding: "2px 8px",
    borderRadius: 10,
    fontSize: 12,
    fontWeight: 500,
  },
  meta: { fontSize: 12, color: "#57606a", marginTop: 12 },
  error: { color: "#b42318", fontSize: 14, marginBottom: 10 },
};

export default function OrdersApp({ token }) {
  const [stock, setStock] = useState({});
  const [orders, setOrders] = useState([]);
  const [product, setProduct] = useState("laptop");
  const [quantity, setQuantity] = useState(1);
  const [servedBy, setServedBy] = useState("");
  const [error, setError] = useState("");

  // Every REST call goes to /api/... with the JWT; nginx picks a gateway.
  const api = useCallback(
    async (path, options = {}) => {
      const res = await fetch(`/api${path}`, {
        ...options,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...options.headers,
        },
      });
      setServedBy(res.headers.get("X-Served-By") || "");
      if (res.status === 401)
        window.dispatchEvent(new CustomEvent("mfe:unauthorized"));
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    },
    [token],
  );

  const reload = useCallback(async () => {
    try {
      const [s, o] = await Promise.all([api("/inventory"), api("/orders")]);
      setStock(s);
      setOrders(o);
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }, [api]);

  useEffect(() => {
    reload();
    // The notifications micro frontend fires this event when a status changes:
    // two micro frontends talking through the browser, without knowing each other.
    window.addEventListener("mfe:order-updated", reload);
    return () => window.removeEventListener("mfe:order-updated", reload);
  }, [reload]);

  async function placeOrder(e) {
    e.preventDefault();
    setError("");
    try {
      await api("/orders", {
        method: "POST",
        body: JSON.stringify({ product, quantity: Number(quantity) }),
      });
      reload();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div>
      <form onSubmit={placeOrder} style={styles.form}>
        <select
          style={styles.input}
          value={product}
          onChange={(e) => setProduct(e.target.value)}
        >
          {Object.entries(stock).map(([name, available]) => (
            <option key={name} value={name}>
              {name} ({available} in stock)
            </option>
          ))}
          <option value="car">car (does not exist)</option>
        </select>
        <input
          style={{ ...styles.input, width: 80 }}
          type="number"
          min="1"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
        <button style={styles.button} type="submit">
          Place order
        </button>
      </form>

      {error && <div style={styles.error}>{error}</div>}

      <table style={styles.table}>
        <thead>
          <tr>
            <th style={styles.th}>#</th>
            <th style={styles.th}>User</th>
            <th style={styles.th}>Product</th>
            <th style={styles.th}>Qty</th>
            <th style={styles.th}>Status</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => (
            <tr key={o.id}>
              <td style={styles.td}>{o.id}</td>
              <td style={styles.td}>{o.user}</td>
              <td style={styles.td}>{o.product}</td>
              <td style={styles.td}>{o.quantity}</td>
              <td style={styles.td} title={o.reason || ""}>
                <span style={{ ...styles.badge, ...STATUS_COLORS[o.status] }}>
                  {o.status}
                </span>
              </td>
            </tr>
          ))}
          {orders.length === 0 && (
            <tr>
              <td style={styles.td} colSpan={5}>
                No orders yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <div style={styles.meta}>
        Last REST request served by: {servedBy || "-"}
      </div>
    </div>
  );
}
