const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const rateLimit = require("express-rate-limit");
const Admin = require("./Admin");
const { requireAdmin, hashToken, SESSION_MINUTES } = require("./requireAdmin");

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many login attempts. Please try again in 15 minutes." },
});

const MAX_FAILED_LOGINS = 5; // wrong passwords in a row before the account is locked
const LOCK_MINUTES = 15;
const KEEP_REPLACED = 10; // replaced sessions remembered, to tell those devices why they were logged out

const sessionEnd = () => new Date(Date.now() + SESSION_MINUTES * 60 * 1000);
// Milliseconds left, for the portal's timer (independent of the clock on the admin's computer).
const msLeft = (expiresAt) => Math.max(0, new Date(expiresAt).getTime() - Date.now());

// Used to make "unknown user" take as long as "wrong password".
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

// POST /api/auth/login
router.post("/login", loginLimiter, async (req, res) => {
  const username = String((req.body && req.body.username) || "").trim().toLowerCase();
  const password = String((req.body && req.body.password) || "");
  if (!username || !password) {
    return res.status(400).json({ message: "Username and password are required." });
  }

  const admin = await Admin.findOne({ username });
  if (admin && admin.lockedUntil && admin.lockedUntil > new Date()) {
    return res.status(429).json({ message: "Too many failed login attempts. Please try again in 15 minutes." });
  }
  const ok = await bcrypt.compare(password, admin ? admin.passwordHash : DUMMY_HASH);
  if (admin && !ok) {
    admin.failedLogins = (admin.failedLogins || 0) + 1;
    if (admin.failedLogins >= MAX_FAILED_LOGINS) {
      admin.lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60 * 1000);
      admin.failedLogins = 0;
      console.warn(`[AUTH] Admin "${admin.username}" locked for ${LOCK_MINUTES} minutes after ${MAX_FAILED_LOGINS} failed logins.`);
    }
    await admin.save();
  }
  if (!admin || !ok) return res.status(401).json({ message: "Invalid username or password." });

  // One login at a time: the new login replaces any other. A device still logged in is logged
  // out and told why (requireAdmin: SESSION_REPLACED) on its next request.
  admin.failedLogins = 0;
  admin.lockedUntil = null;
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = sessionEnd();
  const now = new Date();
  const stillOpen = (admin.sessions || []).filter((s) => s.expiresAt > now);
  admin.replacedSessions = [...(admin.replacedSessions || []), ...stillOpen.map((s) => ({ tokenHash: s.tokenHash, at: now }))].slice(-KEEP_REPLACED);
  admin.sessions = [{ tokenHash: hashToken(token), expiresAt }];
  await admin.save();
  if (stillOpen.length) console.log(`[AUTH] Admin "${admin.username}" logged in on another device; the earlier login was logged out.`);

  res.json({ token, username: admin.username, expiresAt, expiresIn: msLeft(expiresAt) });
});

// GET /api/auth/me  (does not extend the session: the portal also uses it to notice a logout)
router.get("/me", requireAdmin, (req, res) => {
  res.json({ username: req.admin.username, expiresAt: req.adminSession.expiresAt, expiresIn: msLeft(req.adminSession.expiresAt) });
});

// POST /api/auth/extend — the admin opened a page of the portal: 30 minutes from now.
router.post("/extend", requireAdmin, async (req, res) => {
  const expiresAt = sessionEnd();
  await Admin.updateOne(
    { _id: req.admin._id, "sessions.tokenHash": req.adminSession.tokenHash },
    { $set: { "sessions.$.expiresAt": expiresAt } }
  );
  res.json({ expiresAt, expiresIn: msLeft(expiresAt) });
});

// POST /api/auth/logout  (this device only)
router.post("/logout", requireAdmin, async (req, res) => {
  await Admin.updateOne({ _id: req.admin._id }, { $pull: { sessions: { tokenHash: req.adminSession.tokenHash } } });
  res.json({ message: "Logged out." });
});

// POST /api/auth/change-password
router.post("/change-password", requireAdmin, async (req, res) => {
  const currentPassword = String((req.body && req.body.currentPassword) || "");
  const newPassword = String((req.body && req.body.newPassword) || "");
  if (!(await bcrypt.compare(currentPassword, req.admin.passwordHash))) {
    return res.status(400).json({ message: "Current password is incorrect." });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ message: "New password must be at least 8 characters." });
  }
  req.admin.passwordHash = await bcrypt.hash(newPassword, 12);
  // Every other device is logged out: someone who knew the old password loses access now.
  req.admin.sessions = req.admin.sessions.filter((s) => s.tokenHash === req.adminSession.tokenHash);
  await req.admin.save();
  res.json({ message: "Password changed. Other devices have been logged out." });
});

module.exports = router;
