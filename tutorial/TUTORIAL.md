# Scaling Server-Side Notifications with Socket.IO and Redis

*A tutorial for the Service Oriented Architecture course.*

**Working example:** [`tutorial/example`](example), a minimal, self-contained demo (2 servers + nginx + Redis).
**Used in production-like form in:** [`soa-shop`](../soa-shop), where order notifications reach the
user through two load-balanced API gateways.

---

## 1. The problem

Server-side notifications ("your order was confirmed", "you have a new message") are usually delivered
over **WebSockets**. Unlike a REST request, a WebSocket is a **long-lived connection**: once the browser
connects, it stays attached to *one* server process for as long as the page is open.

This is fine with one server. But to handle more users, or to survive a server crash, we run several
instances behind a load balancer. Now a new problem appears:

<p align="center"><img src="images/problem.png" alt="Problem" width="380"></p>

Ana's browser is connected to **Server 1**. The event that should notify her ("order confirmed") is
processed on **Server 2**, for example because the load balancer sent that REST request there, or because a
background service talks to Server 2. Server 2 calls `emit("notification")` for Ana, but Ana has no
connection to Server 2. **The message is silently lost.** Nothing crashes and no error is logged, which
makes this bug hard to notice in development, where you usually run a single instance.

Sticky sessions don't fix this. They only guarantee that *the same client* keeps talking to the same
server. They cannot move an event that happened on another server to the one holding the socket.

## 2. The solution: a shared pub/sub channel

The servers need a way to **broadcast messages to each other**. The classic tool is a **publish/subscribe
channel**, and **Redis** provides a fast, simple one:

- `PUBLISH channel message` sends a message to everybody currently subscribed to `channel`.
- `SUBSCRIBE channel` receives every message published on it.

**Socket.IO** builds on this with the **Redis adapter** (`@socket.io/redis-adapter`). An *adapter* is the
component that decides where an `emit` goes. The default, in-memory adapter only knows the sockets of the
current process. The Redis adapter does two things:

1. Every `io.to(room).emit(...)` is also **published on Redis**.
2. Every instance is **subscribed**, receives the message, and delivers it to the sockets of that room
   that **it** holds.

<p align="center"><img src="images/solution.png" alt="Solution" width="420"></p>

The application code does not change at all. We still write `io.to("user:ana").emit(...)` and the
adapter takes care of the rest.

**Rooms** are the second ingredient. A room is a named group of sockets. If every user's socket joins
`user:<name>`, then "notify Ana" becomes "emit to room `user:ana`", which works whichever server Ana is
connected to, and even if she has several tabs open on different servers.

## 3. Step-by-step implementation

The example in [`tutorial/example`](example) has four containers:

| Container | Role |
|---|---|
| `nginx` | Load balancer, the only entry point (`http://localhost:8080`) |
| `server-1`, `server-2` | Two instances of the same Node.js + Socket.IO server |
| `redis` | The pub/sub channel |

### Step 1: A Socket.IO server with rooms

[`example/server/index.js`](example/server/index.js), simplified:

```js
const io = new Server(server);

io.on("connection", (socket) => {
  const user = socket.handshake.auth.user;      // in a real app: taken from a verified JWT
  socket.join(`user:${user}`);                  // one room per user
  socket.emit("welcome", { server: SERVER_ID });
});

// Any backend code can notify a user:
app.post("/notify", (req, res) => {
  io.to(`user:${req.body.user}`).emit("notification", { text: req.body.text, from: SERVER_ID });
  res.json({ sentBy: SERVER_ID });
});
```

`SERVER_ID` (`server-1` or `server-2`) is included in every message, so we can *see* which instance
emitted it.

### Step 2: Plug in the Redis adapter

```js
const { createAdapter } = require("@socket.io/redis-adapter");
const { createClient } = require("redis");

const pubClient = createClient({ url: "redis://redis:6379" });
const subClient = pubClient.duplicate();          // a subscribed connection can't publish
await Promise.all([pubClient.connect(), subClient.connect()]);

io.adapter(createAdapter(pubClient, subClient));
```

These five lines are the whole fix. Two Redis connections are needed because a Redis connection in
subscriber mode cannot run other commands. In the example, the adapter can be switched off with the
environment variable `USE_REDIS_ADAPTER=false`, so you can reproduce the bug.

### Step 3: A load balancer that understands WebSockets

[`example/nginx/nginx.conf`](example/nginx/nginx.conf):

```nginx
upstream servers {
  server server-1:3000;
  server server-2:3000;
}

location / {
  proxy_pass http://servers;
  proxy_http_version 1.1;                          # WebSockets need HTTP/1.1
  proxy_set_header Upgrade $http_upgrade;          # forward the "upgrade" handshake
  proxy_set_header Connection $connection_upgrade;
  proxy_read_timeout 3600s;                        # don't close idle sockets after 60 s
}
```

A WebSocket starts as an HTTP request with an `Upgrade: websocket` header. By default nginx drops
that header, so without the two `proxy_set_header` lines the connection never upgrades.

### Step 4: The client

[`example/server/public/index.html`](example/server/public/index.html):

```js
const socket = io({ auth: { user: "ana" }, transports: ["websocket"] });
socket.on("welcome", (w) => show(`Connected to ${w.server}`));
socket.on("notification", (n) => show(`${n.text} (emitted by ${n.from})`));
```

`transports: ["websocket"]` skips Socket.IO's HTTP long-polling fallback. Long-polling sends several
HTTP requests that must all reach the same server, which would require sticky sessions in nginx. With
pure WebSockets there is only one connection, so plain round-robin is enough.

## 4. Run it and verify

Requirements: Docker Desktop. From the `tutorial/example` folder:

**a) Reproduce the problem (adapter OFF)**

```bash
USE_REDIS_ADAPTER=false docker compose up --build
```
On Windows PowerShell: `$env:USE_REDIS_ADAPTER="false"; docker compose up --build`.

1. Open http://localhost:8080 and click **Connect**. The page shows, for example, *Connected to server-1*.
2. Send one notification **through each server**. The servers are also published on ports 3001 and 3002
   for this test:
   ```bash
   curl -X POST localhost:3001/notify -H "Content-Type: application/json" -d '{"user":"ana","text":"via server-1"}'
   curl -X POST localhost:3002/notify -H "Content-Type: application/json" -d '{"user":"ana","text":"via server-2"}'
   ```
   PowerShell: `Invoke-RestMethod -Method Post -Uri http://localhost:3002/notify -ContentType 'application/json' -Body '{"user":"ana","text":"via server-2"}'`

**Result:** only the message sent through the server that holds the socket arrives. The other one is lost.

<p align="center"><img src="images/demo-without-adapter.png" alt="Without adapter" width="440"></p>

**b) Apply the fix (adapter ON)**

Stop with `Ctrl+C`, then start again without the variable. The adapter is on by default:

```bash
docker compose down
docker compose up --build
```
(PowerShell: first `Remove-Item Env:USE_REDIS_ADAPTER`.)

Reconnect in the browser and send the same two notifications. **Both arrive**, and the label shows that
one was emitted by the *other* server:

<p align="center"><img src="images/demo-with-adapter.png" alt="With adapter" width="440"></p>

**c) Bonus: see the traffic in Redis**

```bash
docker compose exec redis redis-cli PSUBSCRIBE "socket.io*"
```
Every notification now shows up as a message on a `socket.io#/#user:ana#` channel, which is the adapter
at work.

## 5. How it is used in SOA Shop

The full project applies the same pattern, with one more step:

- Two API gateways (`gateway-1`, `gateway-2`) behind nginx hold the browsers' WebSockets. Each socket is
  authenticated with the user's **JWT** and joins `user:<name>` (admins also join `admins`). See
  [`gateway/index.js`](../soa-shop/gateway/index.js).
- Notifications are produced by a separate **Notifications service** that consumes Kafka events and is
  **not a Socket.IO server at all**. It uses `@socket.io/redis-emitter`, which publishes messages in the
  adapter's format directly to Redis. See [`services/notifications/index.js`](../soa-shop/services/notifications/index.js):
  ```js
  const emitter = new Emitter(redisClient);
  emitter.to(`user:${event.user}`).to("admins").emit("notification", notification);
  ```
  Any backend service, in any language with a Redis emitter, can push to users without knowing which
  gateway they are connected to.

## 6. Limitations and going further

- **Redis pub/sub is fire-and-forget.** If a user is offline, or a gateway restarts during the message,
  the message is gone. For guaranteed delivery, store notifications in a database (or keep them in Kafka)
  and let the client fetch missed ones on reconnect. Socket.IO also offers *connection state recovery*
  and a Redis **Streams** adapter, which can replay recent messages.
- **Redis becomes a critical component.** If it goes down, cross-server delivery stops. In production,
  use Redis Sentinel or Redis Cluster (with the *sharded* adapter, `createShardedAdapter`, on Redis 7+).
- **Every instance receives every message.** That is fine for tens of instances. At very large scale,
  sharded pub/sub limits each instance to the channels it needs.
- **If you keep HTTP long-polling** (for very old browsers or strict proxies), enable sticky sessions,
  e.g. `ip_hash` or a cookie, on the load balancer.
- **Authenticate the socket**, not just the REST API. In the minimal example the user name is trusted for
  simplicity. In SOA Shop it comes from a verified JWT in `io.use(...)`.

## 7. Summary

Scaling WebSockets is not only about adding servers. Each connection is tied to one instance, so the
instances need a **shared channel** to hand messages to each other. With Socket.IO this takes one
adapter, a pub/sub backend (Redis), a WebSocket-aware load balancer and a room per user. The rest of
the application code stays the same.

## References

- Socket.IO documentation, *Redis adapter*: https://socket.io/docs/v4/redis-adapter/
- Socket.IO documentation, *Using multiple nodes*: https://socket.io/docs/v4/using-multiple-nodes/
- Socket.IO documentation, *Adapters and emitters*: https://socket.io/docs/v4/adapter/
- Socket.IO Redis emitter: https://github.com/socketio/socket.io-redis-emitter
- Redis documentation, *Pub/Sub*: https://redis.io/docs/latest/develop/pubsub/
- nginx documentation, *WebSocket proxying*: https://nginx.org/en/docs/http/websocket.html
