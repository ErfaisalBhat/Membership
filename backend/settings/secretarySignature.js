const fs = require("fs");
const path = require("path");
const Setting = require("./Setting");
const { readStoredFile, saveUploads } = require("../documents/upload");

// The Secretary's signature printed on ID cards. The admin can upload a new one (Signature page).
//
// Each member keeps the signature that was current when they were registered
// (Member.secretarySignature): changing it only affects members registered afterwards, including
// applications still waiting for approval. Existing cards never change.
//
// "" means the original signature in idcard/assets/secretary-signature.png. Uploaded signatures
// are kept (Google Drive "Secretary Signatures" folder, or the uploads folder when Drive is off)
// and never deleted, because older cards still use them.

const KEY = "secretarySignature";
const DEFAULT_FILE = path.join(__dirname, "..", "idcard", "assets", "secretary-signature.png");

let current = { filename: "", originalName: "", updatedAt: null, updatedBy: "" };

// Called once at start-up, after the database is connected.
async function loadSecretarySignature() {
  const doc = await Setting.findOne({ key: KEY }).lean();
  if (doc && doc.value && doc.value.filename) {
    current = { filename: doc.value.filename, originalName: doc.value.originalName || "", updatedAt: doc.updatedAt, updatedBy: doc.updatedBy || "" };
  }
}

// The value to store on a member being registered now.
const currentSecretarySignature = () => current.filename;

function secretarySignatureInfo() {
  return { custom: !!current.filename, originalName: current.originalName, updatedAt: current.updatedAt, updatedBy: current.updatedBy };
}

const DEFAULT_IMAGE = fs.readFileSync(DEFAULT_FILE);

// The image for a stored value ("" or a missing file = the original signature), as a Buffer.
async function secretarySignatureImage(filename) {
  return (filename && (await readStoredFile(filename))) || DEFAULT_IMAGE;
}

// file: an uploaded image (multer), already checked. Saved to Google Drive (or the uploads folder).
async function saveSecretarySignature(file, adminEmail = "") {
  const stamp = new Date().toISOString().slice(0, 10);
  await saveUploads({ signature: file }, { label: `Secretary signature ${stamp}`, folder: "Secretary Signatures" });
  const value = { filename: file.filename, originalName: file.originalname };
  const updatedAt = new Date();
  await Setting.findOneAndUpdate({ key: KEY }, { $set: { value, updatedAt, updatedBy: adminEmail } }, { upsert: true });
  current = { ...value, updatedAt, updatedBy: adminEmail };
  return secretarySignatureInfo();
}

module.exports = {
  loadSecretarySignature,
  currentSecretarySignature,
  secretarySignatureInfo,
  secretarySignatureImage,
  saveSecretarySignature,
  DEFAULT_IMAGE,
};
