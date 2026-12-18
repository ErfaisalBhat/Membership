const mongoose = require("mongoose");

const adminSchema = new mongoose.Schema(
  {
    username: { type: String, required: true, unique: true, trim: true, lowercase: true },
    passwordHash: { type: String, required: true },
    // The logged-in device. One login at a time: a new login replaces it (auth.routes.js).
    // Kept as a list for older records. Only a SHA-256 hash of each token is stored.
    sessions: {
      type: [{ _id: false, tokenHash: { type: String, required: true }, expiresAt: { type: Date, required: true } }],
      default: [],
    },
    // Sessions ended by a newer login, so that device is told why it was logged out.
    // Only the last few are kept.
    replacedSessions: {
      type: [{ _id: false, tokenHash: { type: String, required: true }, at: { type: Date, required: true } }],
      default: [],
    },
    // Brute-force protection per account (the IP rate limit alone can be dodged with many IPs).
    failedLogins: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Admin", adminSchema);
