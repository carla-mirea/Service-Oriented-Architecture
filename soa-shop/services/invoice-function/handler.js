// THE FUNCTION (FaaS).
//
// This is all the code a developer writes for a serverless function:
// one handler that receives an event and returns a result. No server,
// no port, no connection to Kafka: the platform (runtime.js) takes care
// of triggering it, running it and sending the result on.
//
// The signature (async handler(event)) is the same one AWS Lambda uses,
// so this file could be deployed to Lambda unchanged.

const PRICES = { laptop: 4500, phone: 2500, headphones: 300 }; // RON

exports.handler = async (event) => {
  const unitPrice = PRICES[event.product] ?? 100;
  const subtotal = unitPrice * event.quantity;
  const vat = Math.round(subtotal * 0.21 * 100) / 100;

  return {
    invoiceNumber: `INV-${new Date().getFullYear()}-${String(event.orderId).padStart(5, "0")}`,
    orderId: event.orderId,
    user: event.user,
    product: event.product,
    quantity: event.quantity,
    unitPrice,
    subtotal,
    vat,
    total: subtotal + vat,
    issuedAt: new Date().toISOString(),
  };
};
