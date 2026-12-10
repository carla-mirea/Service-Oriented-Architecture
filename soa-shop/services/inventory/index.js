const express = require("express");
const amqp = require("amqplib");

const RABBITMQ_URL = process.env.RABBITMQ_URL || "amqp://rabbitmq:5672";
const RESERVE_QUEUE = "inventory.reserve";
const RESULTS_QUEUE = "inventory.results";

// Stock kept in memory (it resets when the container restarts).
const stock = {
  laptop: 10,
  phone: 5,
  headphones: 20,
};

async function retry(name, fn, attempts = 30, delayMs = 3000) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts) throw err;
      console.log(`[inventory] ${name} not ready (${err.message}), retry ${i}/${attempts}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

// Handles one "reserve stock" command and returns the result.
function reserve({ product, quantity }) {
  if (!(product in stock)) return { success: false, reason: `Product '${product}' does not exist` };
  if (stock[product] < quantity) {
    return { success: false, reason: `Not enough stock: ${stock[product]} available` };
  }
  stock[product] -= quantity;
  return { success: true };
}

async function connectRabbit() {
  const connection = await amqp.connect(RABBITMQ_URL);
  connection.on("close", () => {
    console.error("[inventory] RabbitMQ connection closed, exiting so Docker restarts me");
    process.exit(1);
  });
  const channel = await connection.createChannel();
  await channel.assertQueue(RESERVE_QUEUE, { durable: true });
  await channel.assertQueue(RESULTS_QUEUE, { durable: true });

  // Take one message at a time; the next one comes only after ack.
  await channel.prefetch(1);

  await channel.consume(RESERVE_QUEUE, (msg) => {
    const command = JSON.parse(msg.content.toString());
    const result = reserve(command);
    console.log(`[inventory] reserve order ${command.orderId}: ${command.quantity} x ${command.product} -> ${result.success ? "OK" : result.reason}`);

    channel.sendToQueue(
      RESULTS_QUEUE,
      Buffer.from(JSON.stringify({ orderId: command.orderId, ...result })),
      { persistent: true }
    );
    channel.ack(msg);
  });
  console.log("[inventory] connected to RabbitMQ, waiting for reservations");
}

const app = express();
app.use(express.json());

app.get("/health", (req, res) => res.json({ service: "inventory", status: "ok" }));

// GET /  -> all products and their stock (any logged-in user)
app.get("/", (req, res) => res.json(stock));

// GET /:product  -> stock for one product (any logged-in user)
app.get("/:product", (req, res) => {
  const product = req.params.product;
  if (!(product in stock)) {
    return res.status(404).json({ error: `Product '${product}' does not exist` });
  }
  res.json({ product, available: stock[product] });
});

// PUT /:product  { "quantity": 15 }  -> set stock (ADMIN ONLY)
// AUTHORIZATION: the gateway already checked WHO the user is (authentication);
// here we check WHAT they are allowed to do.
app.put("/:product", (req, res) => {
  if (req.headers["x-user-role"] !== "admin") {
    return res.status(403).json({ error: "Only admins can change stock" });
  }
  const { quantity } = req.body || {};
  if (!Number.isInteger(quantity) || quantity < 0) {
    return res.status(400).json({ error: "Send { quantity } as an integer >= 0" });
  }
  stock[req.params.product] = quantity;
  console.log(`[inventory] ${req.headers["x-user-name"]} set ${req.params.product} = ${quantity}`);
  res.json({ product: req.params.product, available: quantity });
});

(async () => {
  await retry("RabbitMQ", connectRabbit);
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`[inventory] listening on port ${PORT}`));
})().catch((err) => {
  console.error("[inventory] fatal:", err);
  process.exit(1);
});
