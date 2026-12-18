const crypto = require("crypto");
const Admin = require("./Admin");

// An admin login lasts 30 minutes. Only opening a page of the admin portal (POST /api/auth/extend,
// sent by the portal on each page change) starts the 30 minutes again; other requests (saving,
// searching, downloading ...) do not.
const SESSION_MINUTES = 30;

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

function bearerToken(req) {
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");
  return scheme === "Bearer" && token ? token : null;
}

const REPLACED_MESSAGE = "You have been logged out because your account was logged in on another device.";
const EXPIRED_MESSAGE = `Your session has ended after ${SESSION_MINUTES} minutes. Please log in again.`;

async function requireAdmin(req, res, next) {
  const token = bearerToken(req);
  if (!token) return res.status(401).json({ message: "Please log in." });
  const tokenHash = hashToken(token);
  const admin = await Admin.findOne({ sessions: { $elemMatch: { tokenHash, expiresAt: { $gt: new Date() } } } });
  if (!admin) {
    const replaced = await Admin.exists({ "replacedSessions.tokenHash": tokenHash });
    return res
      .status(401)
      .json(replaced ? { code: "SESSION_REPLACED", message: REPLACED_MESSAGE } : { code: "SESSION_EXPIRED", message: EXPIRED_MESSAGE });
  }
  req.admin = admin;
  req.adminSession = admin.sessions.find((s) => s.tokenHash === tokenHash);
  next();
}

module.exports = { requireAdmin, hashToken, bearerToken, SESSION_MINUTES };
