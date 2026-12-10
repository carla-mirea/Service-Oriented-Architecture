const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const app = express();
app.use(express.json());

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error("[auth] JWT_SECRET is not set");
  process.exit(1);
}

// Passwords are stored only as bcrypt hashes, never in plain text.
// (In a real app the users and hashes would live in a database.)
const users = [
  { username: "ana", passwordHash: bcrypt.hashSync("parola123", 10), role: "user" },
  { username: "admin", passwordHash: bcrypt.hashSync("admin123", 10), role: "admin" },
];

app.get("/health", (req, res) => res.json({ service: "auth", status: "ok" }));

// POST /login  { "username": "ana", "password": "parola123" }
app.post("/login", async (req, res) => {
  const { username, password } = req.body || {};
  const user = users.find((u) => u.username === username);

  // Same error for "wrong user" and "wrong password", so an attacker
  // can't find out which usernames exist.
  if (!user || !(await bcrypt.compare(password || "", user.passwordHash))) {
    return res.status(401).json({ error: "Invalid username or password" });
  }

  // The token contains who the user is (sub) and their role.
  // It is signed with JWT_SECRET, so nobody can change it without the secret.
  const token = jwt.sign({ sub: user.username, role: user.role }, JWT_SECRET, {
    expiresIn: "1h",
  });

  res.json({ token, expiresIn: 3600 });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`[auth] listening on port ${PORT}`));
