// THE PLATFORM (a minimal local FaaS runtime).
//
// What a FaaS platform (AWS Lambda, OpenFaaS, Azure Functions...) does for you,
// in ~60 lines:
//   1. TRIGGER   - listens for events (here: "OrderConfirmed" on Kafka)
//   2. INVOKE    - starts a NEW, isolated process for every invocation
//                  ("cold start"), runs the handler, then the process dies.
//                  Nothing is kept between invocations: the function is stateless.
//   3. OUTPUT    - takes the result and sends it on (here: "InvoiceGenerated" on Kafka)
//
// The developer only writes handler.js.

const { fork } = require("child_process");
const path = require("path");
const { Kafka, Partitioners } = require("kafkajs");

const KAFKA_BROKER = process.env.KAFKA_BROKER || "kafka:9092";
const TRIGGER_TOPIC = "orders.events";
const TRIGGER_EVENT = "OrderConfirmed";
const OUTPUT_TOPIC = "invoices.events";
const TIMEOUT_MS = 5000;

async function retry(name, fn, attempts = 30, delayMs = 3000) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts) throw err;
      console.log(`[faas] ${name} not ready (${err.message}), retry ${i}/${attempts}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

// Runs handler.js in a brand-new child process, with a timeout.
function invoke(event) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = fork(path.join(__dirname, "invoke.js"));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`timeout after ${TIMEOUT_MS} ms`));
    }, TIMEOUT_MS);

    child.on("message", (msg) => {
      clearTimeout(timer);
      console.log(`[faas] invocation pid=${child.pid} finished in ${Date.now() - started} ms`);
      msg.error ? reject(new Error(msg.error)) : resolve(msg.result);
    });
    child.send(event);
  });
}

(async () => {
  const kafka = new Kafka({ clientId: "invoice-function", brokers: [KAFKA_BROKER] });

  const admin = kafka.admin();
  await retry("Kafka", () => admin.connect());
  await admin.createTopics({
    topics: [TRIGGER_TOPIC, OUTPUT_TOPIC].map((topic) => ({ topic, numPartitions: 3, replicationFactor: 1 })),
  });
  await admin.disconnect();

  const producer = kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner });
  await producer.connect();

  // Its own consumer group, so it receives every event independently of Notifications.
  const consumer = kafka.consumer({ groupId: "invoice-function" });
  consumer.on(consumer.events.CRASH, () => process.exit(1));
  await consumer.connect();
  await consumer.subscribe({ topic: TRIGGER_TOPIC });

  await consumer.run({
    eachMessage: async ({ message }) => {
      const event = JSON.parse(message.value.toString());
      if (event.type !== TRIGGER_EVENT) return; // only this event triggers the function

      console.log(`[faas] trigger: ${event.type} for order ${event.orderId}`);
      try {
        const invoice = await invoke(event);
        await producer.send({
          topic: OUTPUT_TOPIC,
          messages: [{ key: String(event.orderId), value: JSON.stringify({ type: "InvoiceGenerated", ...invoice }) }],
        });
        console.log(`[faas] ${invoice.invoiceNumber} published (total ${invoice.total} RON)`);
      } catch (err) {
        console.error(`[faas] invocation failed for order ${event.orderId}:`, err.message);
      }
    },
  });
  console.log(`[faas] function 'invoice' deployed, trigger = ${TRIGGER_EVENT} on ${TRIGGER_TOPIC}`);
})().catch((err) => {
  console.error("[faas] fatal:", err);
  process.exit(1);
});
