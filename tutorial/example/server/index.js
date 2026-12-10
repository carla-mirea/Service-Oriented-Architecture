const http = require("http");
const path = require("path");
const express = require("express");
const { Server } = require("socket.io");
const { createAdapter } = require("@socket.io/redis-adapter");
const { createClient } = require("redis");

const SERVER_ID = process.env.SERVER_ID || "server";
const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";
const USE_REDIS_ADAPTER = process.env.USE_REDIS_ADAPTER !== "false";

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public"))); // the demo page

const server = http.createServer(app);
const io = new Server(server);

// 1) Each user joins a ROOM named after them. A room can contain sockets
//    on ANY server instance once the Redis adapter is enabled.
io.on("connection", (socket) => {
  const user = String(socket.handshake.auth.user || "anonymous");
  socket.join(`user:${user}`);
  socket.emit("welcome", { server: SERVER_ID, user });
  console.log(`[${SERVER_ID}] ${user} connected`);
  socket.on("disconnect", () => console.log(`[${SERVER_ID}] ${user} disconnected`));
});

// 2) Any backend code can notify a user. Here: POST /notify { user, text }
app.post("/notify", (req, res) => {
  const { user, text } = req.body || {};
  if (!user || !text) return res.status(400).json({ error: "Send { user, text }" });

  io.to(`user:${user}`).emit("notification", { text, from: SERVER_ID, at: new Date().toISOString() });
  console.log(`[${SERVER_ID}] notify ${user}: ${text}`);
  res.json({ sentBy: SERVER_ID, redisAdapter: USE_REDIS_ADAPTER });
});

app.get("/health", (req, res) => res.json({ server: SERVER_ID, redisAdapter: USE_REDIS_ADAPTER }));

async function start() {
  // 3) THE FIX: plug Redis pub/sub into Socket.IO. Every emit is published on
  //    Redis; every instance receives it and delivers it to its local sockets.
  if (USE_REDIS_ADAPTER) {
    const pubClient = createClient({ url: REDIS_URL });
    const subClient = pubClient.duplicate();
    await Promise.all([pubClient.connect(), subClient.connect()]);
    io.adapter(createAdapter(pubClient, subClient));
  }

  server.listen(process.env.PORT || 3000, () =>
    console.log(`[${SERVER_ID}] listening, Redis adapter: ${USE_REDIS_ADAPTER ? "ON" : "OFF"}`)
  );
}

start().catch((err) => {
  console.error(`[${SERVER_ID}] failed to start:`, err.message);
  process.exit(1);
});
