// Runs inside the short-lived child process: loads the handler, runs it once,
// sends the result back to the runtime and exits.
const { handler } = require("./handler");

process.on("message", async (event) => {
  try {
    const result = await handler(event);
    process.send({ result }, () => process.exit(0));
  } catch (err) {
    process.send({ error: err.message }, () => process.exit(1));
  }
});
