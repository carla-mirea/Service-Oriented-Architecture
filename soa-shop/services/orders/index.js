const express = require("express");
const amqp = require("amqplib");
const { Kafka, Partitioners } = require("kafkajs");

const RABBITMQ_URL = process.env.RABBITMQ_URL || "amqp://rabbitmq:5672";
const KAFKA_BROKER = process.env.KAFKA_BROKER || "kafka:9092";

// Queues (RabbitMQ) = COMMANDS: "someone, do this". One consumer handles each message.
const RESERVE_QUEUE = "inventory.reserve"; // Orders -> Inventory
const RESULTS_QUEUE = "inventory.results"; // Inventory -> Orders
// Topic (Kafka) = EVENTS: "this happened". Any number of services can read it.
const ORDERS_TOPIC = "orders.events";

// Orders kept in memory (they reset when the container restarts).
const orders = [];
let nextId = 1;

let channel; // RabbitMQ channel
let producer; // Kafka producer

// Retries a connection until the broker is ready (brokers start slower than Node).
async function retry(name, fn, attempts = 30, delayMs = 3000) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts) throw err;
      console.log(`[orders] ${name} not ready (${err.message}), retry ${i}/${attempts}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

async function publishEvent(type, order, extra = {}) {
  const event = {
    type,
    orderId: order.id,
    user: order.user,
    product: order.product,
    quantity: order.quantity,
    status: order.status,
    timestamp: new Date().toISOString(),
    ...extra,
  };
  // The key (orderId) keeps all events of one order in the same partition, in order.
  await producer.send({
    topic: ORDERS_TOPIC,
    messages: [{ key: String(order.id), value: JSON.stringify(event) }],
  });
  console.log(`[orders] Kafka event ${type} for order ${order.id}`);
}

async function connectRabbit() {
  const connection = await amqp.connect(RABBITMQ_URL);
  connection.on("close", () => {
    console.error("[orders] RabbitMQ connection closed, exiting so Docker restarts me");
    process.exit(1);
  });
  channel = await connection.createChannel();
  // durable: the queue survives a RabbitMQ restart
  await channel.assertQueue(RESERVE_QUEUE, { durable: true });
  await channel.assertQueue(RESULTS_QUEUE, { durable: true });

  // Inventory answers here: { orderId, success, reason }
  await channel.consume(RESULTS_QUEUE, async (msg) => {
    const result = JSON.parse(msg.content.toString());
    const order = orders.find((o) => o.id === result.orderId);
    if (order) {
      order.status = result.success ? "CONFIRMED" : "REJECTED";
      order.reason = result.reason;
      console.log(`[orders] order ${order.id} is now ${order.status}`);
      await publishEvent(
        result.success ? "OrderConfirmed" : "OrderRejected",
        order,
        result.reason ? { reason: result.reason } : {}
      );
    }
    channel.ack(msg); // tell RabbitMQ the message was handled, so it can delete it
  });
  console.log("[orders] connected to RabbitMQ");
}

async function connectKafka() {
  const kafka = new Kafka({ clientId: "orders-service", brokers: [KAFKA_BROKER] });
  const admin = kafka.admin();
  await admin.connect();
  await admin.createTopics({
    topics: [{ topic: ORDERS_TOPIC, numPartitions: 3, replicationFactor: 1 }],
  }); // does nothing if the topic already exists
  await admin.disconnect();

  producer = kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner });
  await producer.connect();
  console.log("[orders] connected to Kafka");
}

const app = express();
app.use(express.json());

app.get("/health", (req, res) => res.json({ service: "orders", status: "ok" }));

// GET /  -> a user sees only their own orders, an admin sees all of them
app.get("/", (req, res) => {
  const username = req.headers["x-user-name"];
  const role = req.headers["x-user-role"];
  const list = role === "admin" ? orders : orders.filter((o) => o.user === username);
  res.json([...list].reverse()); // newest first
});

// POST /  { "product": "laptop", "quantity": 2 }
app.post("/", async (req, res) => {
  const { product, quantity } = req.body || {};
  if (!product || !Number.isInteger(quantity) || quantity <= 0) {
    return res.status(400).json({ error: "Send { product, quantity } with quantity > 0" });
  }

  const order = {
    id: nextId++,
    user: req.headers["x-user-name"], // set by the gateway from the JWT
    product,
    quantity,
    status: "PENDING",
    createdAt: new Date().toISOString(),
  };
  orders.push(order);

  // 1) Event (Kafka): "an order was created" -> whoever is interested reacts.
  await publishEvent("OrderCreated", order);

  // 2) Command (RabbitMQ): "Inventory, reserve stock for this order".
  //    If Inventory is down, the message simply waits in the queue.
  channel.sendToQueue(
    RESERVE_QUEUE,
    Buffer.from(JSON.stringify({ orderId: order.id, product, quantity })),
    { persistent: true }
  );
  console.log(`[orders] ${order.user} created order ${order.id}, reservation queued`);

  // 202 Accepted = "received, being processed" (the result comes later, asynchronously)
  res.status(202).json(order);
});

(async () => {
  await retry("RabbitMQ", connectRabbit);
  await retry("Kafka", connectKafka);
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`[orders] listening on port ${PORT}`));
})().catch((err) => {
  console.error("[orders] fatal:", err);
  process.exit(1);
});
