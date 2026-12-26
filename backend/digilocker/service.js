const crypto = require("crypto");
const DigilockerVerification = require("./DigilockerVerification");
const { digilockerProvider, digilockerProblem } = require("./provider");
const { DigilockerError, MESSAGES } = require("./errors");
const { mapAadhaar, lockedPaths, cleanStored } = require("./aadhaar");
const health = require("./health");
const { FRONTEND_URL, ORG_CODE, ORG_NAME } = require("../config/membership");

// Aadhaar auto-fill for the join form:
//   start()    -> URL of the DigiLocker consent page; DigiLocker sends the applicant back to
//                 /join?type=<plan>&dl=<verificationId>
//   complete() -> asks Cashfree for the Aadhaar details and returns them to fill the form
// Only when Cashfree is down or out of credits (kind UNAVAILABLE) does the applicant fill the
// form by hand; otherwise (denied, expired, not finished) they are asked to try DigiLocker again.

// The photo bytes as a Buffer. After toObject() Mongoose gives a BSON Binary, which
// Buffer.from() silently turns into an empty buffer, so it is unwrapped here.
function photoBytes(a) {
  const d = a && a.photo && a.photo.data;
  if (!d) return Buffer.alloc(0);
  if (d._bsontype === "Binary") return Buffer.from(d.buffer).subarray(0, d.position);
  return Buffer.from(d);
}
const hasPhoto = (a) => photoBytes(a).length > 0;

// What the join page gets: the details to fill in, which fields to lock, and the Aadhaar
// photo as a data: URL to show in place of the photograph upload.
function publicResult(v) {
  const a = cleanStored(v.aadhaar ? (v.aadhaar.toObject ? v.aadhaar.toObject() : v.aadhaar) : {});
  return {
    verified: true,
    verificationId: v.verificationId,
    last4: a.last4 || "",
    prefill: { name: a.name, dob: a.dob, gender: a.gender, fatherName: a.fatherName, address: a.address, mobile: a.mobile || "" },
    photo: hasPhoto(a) ? `data:${a.photo.mimeType};base64,${photoBytes(a).toString("base64")}` : "",
    locked: lockedPaths(a),
  };
}

// On submission: the fields that came from Aadhaar always take the verified values,
// never what the browser sent.
function applyVerified(input, v) {
  const a = cleanStored(v.aadhaar ? (v.aadhaar.toObject ? v.aadhaar.toObject() : v.aadhaar) : {});
  for (const k of ["name", "dob", "gender", "fatherName"]) if (a[k]) input[k] = a[k];
  const ad = a.address || {};
  input.address = { ...(input.address || {}) };
  if (ad.line1) {
    input.address.line1 = ad.line1;
    input.address.line2 = ad.line2 || "";
  }
  for (const k of ["city", "state", "pincode"]) if (ad[k]) input.address[k] = ad[k];
  if (a.mobile) input.whatsapp = a.mobile;
}

// The Aadhaar photo, shaped like an uploaded file (in memory) so it is checked and saved as
// the application's photograph. null when DigiLocker gave no photo.
async function photoFile(v) {
  const a = v.aadhaar || {};
  if (!hasPhoto(a)) return null;
  const data = photoBytes(a);
  const ext = a.photo.mimeType === "image/png" ? ".png" : ".jpg";
  return { fieldname: "photo", buffer: data, originalname: `aadhaar-photo${ext}`, mimetype: a.photo.mimeType, size: data.length };
}

// rekyc: a member's re-KYC; DigiLocker then sends them back to /account?rekyc=<id>.
async function start(email, membershipType, { rekyc = false } = {}) {
  if (digilockerProblem()) throw new DigilockerError("UNAVAILABLE", digilockerProblem());
  const provider = digilockerProvider();
  const verificationId = `${ORG_CODE}-${crypto.randomBytes(10).toString("hex")}`.slice(0, 50);
  const record = await DigilockerVerification.create({ verificationId, email, provider: provider.name, purpose: rekyc ? "REKYC" : "JOIN" });
  const redirectUrl = rekyc
    ? `${FRONTEND_URL}/account?rekyc=${encodeURIComponent(verificationId)}`
    : `${FRONTEND_URL}/join?type=${encodeURIComponent(membershipType)}&dl=${encodeURIComponent(verificationId)}`;
  try {
    const { url } = await provider.createUrl({
      verificationId,
      redirectUrl,
      // Cashfree allows only letters, numbers, spaces and underscores here (no hyphen), under 50 characters.
      purpose: rekyc ? "Membership KYC renewal" : "Membership application",
      companyName: ORG_NAME, // shown on DigiLocker's consent screen ("share with …")
    });
    return { url };
  } catch (err) {
    record.status = "FAILED";
    record.failureKind = err.kind || "UNAVAILABLE";
    record.failureDetail = String(err.message).slice(0, 300);
    await record.save();
    console.error(`[DIGILOCKER] start failed for ${verificationId}:`, err.message);
    // Only a failed join marks DigiLocker down: a re-KYC problem must not send new applicants to the manual form.
    if (record.failureKind === "UNAVAILABLE" && !rekyc) health.markDown(err.message);
    throw err instanceof DigilockerError ? err : new DigilockerError("UNAVAILABLE", err.message);
  }
}

// Returns { verified: true, ... } or { verified: false, kind, message }. Never throws for
// DigiLocker problems, so the join page can always fall back to the manual form.
async function complete(email, verificationId, { rekyc = false } = {}) {
  const record = await DigilockerVerification.findOne({
    verificationId: String(verificationId || ""),
    email,
    purpose: rekyc ? "REKYC" : { $ne: "REKYC" },
  });
  if (!record) return { verified: false, kind: "EXPIRED", message: "This DigiLocker verification was not found or has expired." };
  if (record.status === "VERIFIED") return publicResult(record);

  const provider = digilockerProvider();
  try {
    if (!provider || provider.name !== record.provider) throw new DigilockerError("UNAVAILABLE", "Provider changed or switched off");
    const doc = await provider.fetchAadhaar(record.verificationId);
    const mapped = await mapAadhaar(doc);
    if (!mapped.name) throw new DigilockerError("UNAVAILABLE", "Aadhaar document had no name");
    record.status = "VERIFIED";
    record.verifiedAt = new Date();
    record.failureKind = "";
    record.failureDetail = "";
    record.aadhaar = mapped;
    await record.save();
    return publicResult(record);
  } catch (err) {
    const kind = err instanceof DigilockerError ? err.kind : "UNAVAILABLE";
    record.status = "FAILED";
    record.failureKind = kind;
    record.failureDetail = String(err.message).slice(0, 300);
    await record.save();
    console.error(`[DIGILOCKER] complete failed for ${record.verificationId} (${kind}):`, err.message);
    if (kind === "UNAVAILABLE" && !rekyc) health.markDown(err.message);
    return { verified: false, kind, message: MESSAGES[kind] || MESSAGES.UNAVAILABLE };
  }
}

// For the form submission: this applicant's verified record (the given one, else their
// latest), or null. Once an applicant is verified, their Aadhaar details are always used.
async function findVerified(email, verificationId) {
  if (verificationId) {
    const v = await DigilockerVerification.findOne({ verificationId: String(verificationId), email, status: "VERIFIED", purpose: { $ne: "REKYC" } });
    if (v) return v;
  }
  return DigilockerVerification.findOne({ email, status: "VERIFIED", purpose: { $ne: "REKYC" } }).sort({ verifiedAt: -1 });
}

// The applicant's latest successful verification, to fill the form again after a refresh,
// a closed tab or a new email login — so they are never asked to use DigiLocker twice.
async function latestVerified(email) {
  const v = await DigilockerVerification.findOne({ email, status: "VERIFIED", purpose: { $ne: "REKYC" } }).sort({ verifiedAt: -1 });
  return v ? publicResult(v) : null;
}

// Re-KYC: the verified record of this member's DigiLocker attempt, or null. name and last4 are
// for the re-KYC history; members/rekycUpdate.js puts the rest of `record` on the member.
async function rekycResult(email, verificationId) {
  const record = await DigilockerVerification.findOne({ verificationId: String(verificationId || ""), email, purpose: "REKYC", status: "VERIFIED" });
  if (!record) return null;
  const a = cleanStored(record.aadhaar ? record.aadhaar.toObject ? record.aadhaar.toObject() : record.aadhaar : {});
  return { record, name: a.name || "", last4: a.last4 || "" };
}

module.exports = { start, complete, findVerified, latestVerified, applyVerified, photoFile, rekycResult };
