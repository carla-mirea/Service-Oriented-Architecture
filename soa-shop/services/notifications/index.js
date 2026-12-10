const { Kafka } = require("kafkajs");
const { createClient } = require("redis");
const { Emitter } = require("@socket.io/redis-emitter");

const KAFKA_BROKER = process.env.KAFKA_BROKER || "kafka:9092";
const REDIS_URL = process.env.REDIS_URL || "redis://redis:6379";
const TOPICS = ["orders.events", "invoices.events"];

async function retry(name, fn, attempts = 30, delayMs = 3000) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts) throw err;
      console.log(`[notifications] ${name} not ready (${err.message}), retry ${i}/${attempts}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

// Turns a Kafka event into a human-readable message.
function toMessage(event) {
  const what = `${event.quantity} x ${event.product}`;
  switch (event.type) {
    case "OrderCreated":
      return `Order #${event.orderId} (${what}) received, checking stock...`;
    case "OrderConfirmed":
      return `Order #${event.orderId} (${what}) confirmed!`;
    case "OrderRejected":
      return `Order #${event.orderId} rejected: ${event.reason}`;
    case "InvoiceGenerated":
      return `Invoice ${event.invoiceNumber} for order #${event.orderId} is ready: ${event.total} RON`;
    default:
      return null;
  }
}

(async () => {
  // Redis emitter: sends Socket.IO messages WITHOUT being a Socket.IO server.
  // It publishes them on Redis; every gateway (through the Redis adapter) receives them
  // and the one that holds the user's WebSocket delivers it.
  const redis = createClient({ url: REDIS_URL });
  await retry("Redis", () => redis.connect());
  const emitter = new Emitter(redis);
  console.log("[notifications] connected to Redis");

  const kafka = new Kafka({ clientId: "notifications-service", brokers: [KAFKA_BROKER] });

  const admin = kafka.admin();
  await retry("Kafka", () => admin.connect());
  await admin.createTopics({
    topics: TOPICS.map((topic) => ({ topic, numPartitions: 3, replicationFactor: 1 })),
  });
  await admin.disconnect();

  // groupId: all instances of this service share the work. A DIFFERENT group
  // (like the invoice function) gets its own copy of every event.
  const consumer = kafka.consumer({ groupId: "notifications-service" });
  consumer.on(consumer.events.CRASH, () => process.exit(1));
  await consumer.connect();
  await consumer.subscribe({ topics: TOPICS });

  await consumer.run({
    eachMessage: async ({ topic, message }) => {
      const event = JSON.parse(message.value.toString());
      const text = toMessage(event);
      if (!text) return;

      const notification = { ...event, text, sentAt: new Date().toISOString() };
      // Room "user:<name>" = all browser tabs of that user; "admins" = every admin.
      emitter.to(`user:${event.user}`).to("admins").emit("notification", notification);
      console.log(`[notifications] (${topic}) -> ${event.user}: ${text}`);
    },
  });
  console.log("[notifications] listening to Kafka topics:", TOPICS.join(", "));
})().catch((err) => {
  console.error("[notifications] fatal:", err);
  process.exit(1);
});
