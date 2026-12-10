import React, { useEffect, useState } from "react";

// THE SHELL (host application).
// It owns only the page layout and the login. The real features live in two
// MICRO FRONTENDS, built and deployed separately, and loaded here AT RUNTIME:
//   <orders-mfe>         from /mfe/orders/mfe-orders.js
//   <notifications-mfe>  from /mfe/notifications/mfe-notifications.js
// Each one is a Web Component (custom HTML element), so the shell doesn't
// need to know how it is built inside.
const MICRO_FRONTENDS = {
  orders: "/mfe/orders/mfe-orders.js",
  notifications: "/mfe/notifications/mfe-notifications.js",
};

// Loads a script once; resolves when it's ready, rejects if it can't be loaded.
function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const script = document.createElement("script");
    script.src = src;
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(new Error(`Could not load ${src}`));
    };
    document.head.appendChild(script);
  });
}

// Reads the (non-secret) payload of the JWT to show who is logged in.
function readToken(token) {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return { username: payload.sub, role: payload.role };
  } catch {
    return null;
  }
}

function Login({ onLogin }) {
  const [username, setUsername] = useState("ana");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setError(data.error || "Login failed");
    onLogin(data.token);
  }

  return (
    <div className="card login">
      <h2>Sign in</h2>
      <form onSubmit={submit}>
        <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Username" />
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" />
        <button type="submit">Sign in</button>
        {error && <div className="error">{error}</div>}
        <div className="hint">Demo users: ana / parola123 (user), admin / admin123 (admin)</div>
      </form>
    </div>
  );
}

// A slot for one micro frontend. If it fails to load, only this box shows an
// error; the rest of the page keeps working (failure isolation).
function MicroFrontend({ name, status, token, title }) {
  return (
    <section className="card">
      <h2>
        {title}
        <span className="tag">micro frontend: {name}</span>
      </h2>
      {status === "error" && <div className="error">This module is unavailable right now.</div>}
      {status === "loading" && <div className="hint">Loading module...</div>}
      {status === "ready" && name === "orders" && <orders-mfe token={token}></orders-mfe>}
      {status === "ready" && name === "notifications" && <notifications-mfe token={token}></notifications-mfe>}
    </section>
  );
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem("token"));
  const [status, setStatus] = useState({ orders: "loading", notifications: "loading" });
  const user = token ? readToken(token) : null;

  function login(newToken) {
    localStorage.setItem("token", newToken);
    setToken(newToken);
  }

  function logout() {
    localStorage.removeItem("token");
    setToken(null);
  }

  // Micro frontends tell the shell when the token is rejected (e.g. expired).
  useEffect(() => {
    window.addEventListener("mfe:unauthorized", logout);
    return () => window.removeEventListener("mfe:unauthorized", logout);
  }, []);

  // Load each micro frontend independently, after login.
  useEffect(() => {
    if (!token) return;
    for (const [name, src] of Object.entries(MICRO_FRONTENDS)) {
      loadScript(src)
        .then(() => setStatus((s) => ({ ...s, [name]: "ready" })))
        .catch(() => setStatus((s) => ({ ...s, [name]: "error" })));
    }
  }, [token]);

  return (
    <>
      <header>
        <h1>SOA Shop</h1>
        {user && (
          <div className="who">
            <span>
              {user.username} ({user.role})
            </span>
            <button className="secondary" onClick={logout}>
              Log out
            </button>
          </div>
        )}
      </header>
      <main>
        {!user ? (
          <Login onLogin={login} />
        ) : (
          <div className="grid">
            <MicroFrontend name="orders" title="Orders" status={status.orders} token={token} />
            <MicroFrontend name="notifications" title="Live notifications" status={status.notifications} token={token} />
          </div>
        )}
      </main>
    </>
  );
}
