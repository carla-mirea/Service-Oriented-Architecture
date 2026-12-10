const http = require("http");
const express = require("express");
const jwt = require("jsonwebtoken");
const { Server } = require("socket.io");
const { createAdapter } = require("@socket.io/redis-adapter");
const { createClient } = require("redis");

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error("[gateway] JWT_SECRET is not set");
  process.exit(1);
}

// Each gateway instance has a name, so we can SEE which one served a request.
const GATEWAY_ID = process.env.GATEWAY_ID || "gateway";
const REDIS_URL = process.env.REDIS_URL || "redis://redis:6379";

// Where each internal service lives. Inside Docker Compose, a service
// is reachable by its name (auth, orders, inventory).
const services = {
  auth: process.env.AUTH_URL || "http://auth:3000",
  orders: process.env.ORDERS_URL || "http://orders:3000",
  inventory: process.env.INVENTORY_URL || "http://inventory:3000",
};

// Routes anyone can call without a token.
const publicRoutes = [{ method: "POST", path: "/auth/login" }];

async function retry(name, fn, attempts = 30, delayMs = 3000) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts) throw err;
      console.log(`[${GATEWAY_ID}] ${name} not ready (${err.message}), retry ${i}/${attempts}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

const app = express();
app.use(express.json());

// Every response says which gateway instance produced it.
app.use((req, res, next) => {
  res.setHeader("X-Served-By", GATEWAY_ID);
  next();
});

app.get("/health", (req, res) => res.json({ service: GATEWAY_ID, status: "ok" }));

// Checks a JWT and returns { username, role }, or throws.
function verifyToken(token) {
  const payload = jwt.verify(token, JWT_SECRET); // checks signature + expiry
  return { username: payload.sub, role: payload.role };
}

// 1) AUTHENTICATION: check the JWT on every /api request except public ones.
function authenticate(req, res, next) {
  const isPublic = publicRoutes.some((r) => r.method === req.method && r.path === req.path);
  if (isPublic) return next();

  // Expected header:  Authorization: Bearer <token>
  const [scheme, token] = (req.headers.authorization || "").split(" ");
  if (scheme !== "Bearer" || !token) {
    return res.status(401).json({ error: "Missing token. Log in at POST /api/auth/login" });
  }
  try {
    req.user = verifyToken(token);
    next();
  } catch (err) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}

// 2) FORWARDING: /api/<service>/<rest>  ->  <service>/<rest>
// Example: GET /api/inventory/laptop  ->  GET http://inventory:3000/laptop
async function forward(req, res) {
  const url = new URL(req.url, "http://placeholder");
  const [, serviceName, ...rest] = url.pathname.split("/");
  const target = services[serviceName];
  if (!target) {
    return res.status(404).json({ error: `Unknown service '${serviceName}'` });
  }

  const targetUrl = `${target}/${rest.join("/")}${url.search}`;
  console.log(`[${GATEWAY_ID}] ${req.user?.username || "anonymous"} ${req.method} ${req.originalUrl} -> ${targetUrl}`);

  // The services trust these headers because only the gateway can reach them.
  // We build the headers ourselves, so a client can't fake x-user-* values.
  const headers = { "Content-Type": "application/json" };
  if (req.user) {
    headers["x-user-name"] = req.user.username;
    headers["x-user-role"] = req.user.role;
  }

  try {
    const hasBody = !["GET", "HEAD"].includes(req.method);
    const response = await fetch(targetUrl, {
      method: req.method,
      headers,
      body: hasBody ? JSON.stringify(req.body) : undefined,
    });
    const text = await response.text();
    res
      .status(response.status)
      .type(response.headers.get("content-type") || "application/json")
      .send(text);
  } catch (err) {
    console.error(`[${GATEWAY_ID}] ${serviceName} unreachable:`, err.message);
    res.status(502).json({ error: `Service '${serviceName}' is unavailable` });
  }
}

app.use("/api", authenticate, forward);

// 3) SERVER-SIDE NOTIFICATIONS: Socket.IO (WebSockets) on the same port.
const server = http.createServer(app);
const io = new Server(server);

// A WebSocket must be authenticated too: the browser sends the JWT when connecting.
io.use((socket, next) => {
  try {
    socket.data.user = verifyToken(socket.handshake.auth?.token);
    next();
  } catch (err) {
    next(new Error("unauthorized"));
  }
});

io.on("connection", (socket) => {
  const { username, role } = socket.data.user;
  // Rooms: a message for "user:ana" reaches every tab Ana has open, on ANY gateway.
  socket.join(`user:${username}`);
  if (role === "admin") socket.join("admins");

  console.log(`[${GATEWAY_ID}] WebSocket connected: ${username}`);
  socket.emit("welcome", { gateway: GATEWAY_ID, user: username });
  socket.on("disconnect", () => console.log(`[${GATEWAY_ID}] WebSocket disconnected: ${username}`));
});

(async () => {
  // 4) SCALABILITY: the Redis adapter links the Socket.IO servers of ALL gateways.
  // When anyone emits to "user:ana", the message goes through Redis pub/sub to
  // every gateway, and the one where Ana is connected delivers it.
  const pubClient = createClient({ url: REDIS_URL });
  const subClient = pubClient.duplicate();
  await retry("Redis", () => Promise.all([pubClient.connect(), subClient.connect()]));
  io.adapter(createAdapter(pubClient, subClient));
  console.log(`[${GATEWAY_ID}] Socket.IO linked to Redis`);

  const PORT = process.env.PORT || 3000;
  server.listen(PORT, () => console.log(`[${GATEWAY_ID}] listening on port ${PORT}`));
})().catch((err) => {
  console.error(`[${GATEWAY_ID}] fatal:`, err);
  process.exit(1);
});
