const crypto = require("crypto");
const drive = require("../documents/drive");

// Keeps a copy of each member's ID card in Google Drive ("ID Cards/AM0001 - Name.pdf").
//
// Cards are still made fresh whenever they are downloaded or emailed. Each time, this checks
// whether anything printed on the card changed since the copy in Drive was saved (the
// fingerprint below); only then is that file replaced. One file per member; it is renamed
// when the membership ID or the name changes. Runs in the background: a Drive problem is
// logged and never stops a card from being downloaded or emailed.

const pick = (v) => (v && typeof v.toObject === "function" ? v.toObject() : v);

// Change when the way cards are drawn changes, so the copies in Drive are replaced
// (2: signature backgrounds also removed from shadowed / unevenly lit photos;
//  4: after a plan change the back shows the previous membership IDs;
//  5: "Father/Husband" label instead of "Father's Name").
const CARD_DESIGN = 5;

// Everything printed on the card.
function fingerprint(member) {
  const docs = pick(member.documents) || {};
  const data = [
    CARD_DESIGN,
    member.membershipId, member.membershipType, member.name, member.fatherName, member.contactPerson,
    member.dob, member.joinDate, member.expiryDate,
    (member.planHistory || []).map((p) => p.membershipId), pick(member.address), member.whatsapp,
    member.verifyToken, member.secretarySignature,
    docs.photo && docs.photo.filename, docs.signature && docs.signature.filename,
  ];
  return crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

const fileName = (member) =>
  `${member.membershipId} - ${String(member.name || "").replace(/[\\/:*?"<>|\r\n]+/g, " ").trim()}.pdf`.slice(0, 150);

// One save at a time per member, so two downloads at once don't create two files.
const queues = new Map();

function keepIdCardCopy(member, pdf) {
  if (!drive.driveEnabled() || !member || !member._id) return;
  const id = String(member._id);
  const run = (queues.get(id) || Promise.resolve())
    .then(() => save(member, pdf))
    .catch((err) => console.error(`[ID CARD] Could not save the card of ${member.membershipId} to Google Drive:`, err.message))
    .finally(() => {
      if (queues.get(id) === run) queues.delete(id);
    });
  queues.set(id, run);
}

async function save(member, pdf) {
  const Member = require("../members/Member"); // here, not at the top: Member is not needed by cards otherwise
  const current = await Member.findById(member._id).select("idCardFile").lean();
  if (!current) return; // member deleted meanwhile
  const stored = current.idCardFile || {};
  const print = fingerprint(member);
  if (stored.driveId && stored.fingerprint === print) return; // the copy in Drive is up to date

  let driveId = stored.driveId;
  if (driveId) {
    try {
      await drive.updateFile(driveId, pdf, { name: fileName(member), mimeType: "application/pdf" });
    } catch (err) {
      if (err.status !== 404) throw err;
      driveId = ""; // deleted in Drive by someone: make a new one
    }
  }
  if (!driveId) driveId = await drive.uploadFile(pdf, { name: fileName(member), mimeType: "application/pdf", folder: "ID Cards" });
  await Member.updateOne({ _id: member._id }, { $set: { idCardFile: { driveId, fingerprint: print, savedAt: new Date() } } });
}

module.exports = { keepIdCardCopy };
