const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const { removeSignatureBackground, tooManyPixels, hasSharp } = require("./signatureImage");
const drive = require("./drive");

// Uploaded documents (photo, signature, ID proof, the Secretary's signature).
//
// Where they are kept: Google Drive when GOOGLE_DRIVE_ENABLED=true (see documents/drive.js),
// otherwise the uploads folder on this server. The stored name says which:
//   "gd:<Drive file ID>"     a file on Google Drive
//   "<random hex>.<ext>"     a file in the uploads folder (older files, or Drive switched off)
// Both kinds can be read at the same time, so files saved before Drive was switched on keep
// working until they are moved (npm run drive-migrate).
//
// Uploads are held in memory until they have been checked, and only then saved
// (saveUploads), so files of a form that fails validation are never written anywhere.

const UPLOAD_DIR = path.resolve(__dirname, "..", process.env.UPLOAD_DIR || "uploads");
const DRIVE_PREFIX = "gd:";
const isDriveName = (name) => typeof name === "string" && name.startsWith(DRIVE_PREFIX);

const IMAGE = ["image/jpeg", "image/png"];
const IMAGE_OR_PDF = [...IMAGE, "application/pdf"];

const DOCUMENT_FIELDS = {
  photo: { label: "Passport size photograph", types: IMAGE },
  signature: { label: "Signature", types: IMAGE },
  idProof: { label: "Valid ID card", types: IMAGE_OR_PDF },
  // Institutional only
  registrationCertificate: { label: "Registration certificate", types: IMAGE_OR_PDF },
  boardResolution: { label: "Board resolution", types: IMAGE_OR_PDF },
};

// A document kind from a request (URL or upload field): own keys only, never inherited ones
// such as "constructor".
const isDocumentField = (key) => typeof key === "string" && Object.hasOwn(DOCUMENT_FIELDS, key);

const EXT = { "image/jpeg": ".jpg", "image/png": ".png", "application/pdf": ".pdf" };
const MAX_FILE_MB = 5;

class UploadError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: Object.keys(DOCUMENT_FIELDS).length, fields: 5 },
  fileFilter: (req, file, cb) => {
    if (!isDocumentField(file.fieldname)) return cb(new UploadError("Unexpected file field."));
    const field = DOCUMENT_FIELDS[file.fieldname];
    if (!field.types.includes(file.mimetype)) {
      const allowed = field.types.includes("application/pdf") ? "a JPG, PNG or PDF file" : "a JPG or PNG image";
      return cb(new UploadError(`${field.label} must be ${allowed}.`));
    }
    cb(null, true);
  },
});

const memberUpload = upload.fields(Object.keys(DOCUMENT_FIELDS).map((name) => ({ name, maxCount: 1 })));

// { photo: [file] } -> { photo: file }
function pickFiles(reqFiles) {
  const out = {};
  for (const key of Object.keys(DOCUMENT_FIELDS)) {
    if (reqFiles && reqFiles[key] && reqFiles[key][0]) out[key] = reqFiles[key][0];
  }
  return out;
}

// The browser-supplied type can lie, so check the first bytes of each file.
const MAGIC = {
  "image/jpeg": [0xff, 0xd8, 0xff],
  "image/png": [0x89, 0x50, 0x4e, 0x47],
  "application/pdf": [0x25, 0x50, 0x44, 0x46],
};

// Also turns a valid JPG signature into a PNG (see cleanSignature). Nothing is saved here.
async function checkFileContents(files) {
  const errors = {};
  for (const [key, file] of Object.entries(files)) {
    if (file.filename) continue; // already saved (checked when it was uploaded)
    const expected = MAGIC[file.mimetype];
    const buf = file.buffer || Buffer.alloc(0);
    if (!expected || !expected.every((b, i) => buf[i] === b)) {
      errors[`documents.${key}`] = `${DOCUMENT_FIELDS[key].label} is not a valid ${file.mimetype.split("/")[1].toUpperCase()} file.`;
    } else if (IMAGE.includes(file.mimetype) && (await tooManyPixels(buf))) {
      // A small file holding a gigantic image ("decompression bomb"), see signatureImage.js.
      errors[`documents.${key}`] = `${DOCUMENT_FIELDS[key].label} is too large in pixels. Please upload a smaller image.`;
    }
  }
  if (files.signature && !files.signature.filename && !errors["documents.signature"]) await cleanSignature(files.signature);
  return errors;
}

// Signatures (member's or Secretary's, JPG or PNG) are saved as a PNG with the background
// removed. The file object is updated in place. Without the "sharp" package (or if it fails)
// the upload is kept as it is.
async function cleanSignature(file) {
  const png = await removeSignatureBackground(file.buffer);
  if (!png) {
    if (!hasSharp()) console.warn('[UPLOAD] Signature kept as uploaded: the "sharp" package is not installed (run npm install).');
    return;
  }
  Object.assign(file, {
    buffer: png,
    mimetype: "image/png",
    size: png.length,
    originalname: String(file.originalname || "signature").replace(/\.(jpe?g|png)$/i, "") + ".png",
  });
}

// ---------- Saving, reading and deleting stored files ----------

const safeName = (s) => String(s || "").replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);

// Saves bytes and returns the stored name (see the top of this file).
// name: the file name shown in Google Drive; folder: the Drive folder (documents/drive.js).
async function storeBuffer(buffer, { mimeType, name, folder = "Documents" }) {
  const ext = EXT[mimeType] || "";
  if (drive.driveEnabled()) {
    const base = safeName(name) || crypto.randomBytes(8).toString("hex");
    const id = await drive.uploadFile(buffer, { name: base.endsWith(ext) ? base : base + ext, mimeType, folder });
    return DRIVE_PREFIX + id;
  }
  await fs.promises.mkdir(UPLOAD_DIR, { recursive: true });
  const filename = crypto.randomBytes(16).toString("hex") + ext;
  await fs.promises.writeFile(localPath(filename), buffer);
  return filename;
}

// Saves checked uploads ({ photo: file, ... }); each file gets its stored name in
// file.filename. label (e.g. the person's name) names the files in Google Drive.
// If one cannot be saved, the error is thrown (the ones already saved are kept, see removeStoredFiles).
async function saveUploads(files, { label = "", folder = "Documents" } = {}) {
  const saved = [];
  try {
    for (const [key, file] of Object.entries(files)) {
      if (file.filename) continue;
      const kind = DOCUMENT_FIELDS[key] ? DOCUMENT_FIELDS[key].label : key;
      file.filename = await storeBuffer(file.buffer, { mimeType: file.mimetype, name: [label, kind].filter(Boolean).join(" - "), folder });
      saved.push(file.filename);
    }
  } catch (err) {
    await removeStoredFiles(saved);
    for (const file of Object.values(files)) if (saved.includes(file.filename)) file.filename = undefined;
    console.error("[UPLOAD] Could not save the files:", err.message);
    const e = new Error("The documents could not be saved just now. Please try again in a minute.");
    e.status = 503;
    e.expose = true;
    throw e;
  }
}

function toStoredFile(file) {
  return { filename: file.filename, originalName: file.originalname, mimeType: file.mimetype, size: file.size };
}

function localPath(filename) {
  // Stored names are random hex + extension; basename() guards against traversal anyway.
  return path.join(UPLOAD_DIR, path.basename(filename));
}

// Stored files never change (a new upload gets a new name), so recently read ones are kept in
// memory: ID cards and the admin pages then don't download the same photo from Drive again.
const cache = new Map();
const CACHE_MAX_BYTES = 64 * 1024 * 1024;
let cacheBytes = 0;

function remember(filename, buf) {
  if (buf.length > CACHE_MAX_BYTES / 4) return;
  cache.set(filename, buf);
  cacheBytes += buf.length;
  while (cacheBytes > CACHE_MAX_BYTES) {
    const [oldest, old] = cache.entries().next().value;
    cache.delete(oldest);
    cacheBytes -= old.length;
  }
}

// The file's bytes, or null when it is missing (or Drive cannot be reached; logged).
async function readStoredFile(filename) {
  if (!filename) return null;
  if (cache.has(filename)) {
    const buf = cache.get(filename);
    cache.delete(filename); // most recently used goes to the end
    cache.set(filename, buf);
    return buf;
  }
  let buf;
  try {
    buf = isDriveName(filename)
      ? await drive.downloadFile(filename.slice(DRIVE_PREFIX.length))
      : await fs.promises.readFile(localPath(filename));
  } catch (err) {
    if (err.code !== "ENOENT" && err.status !== 404) console.error(`[UPLOAD] Could not read ${filename}:`, err.message);
    return null;
  }
  remember(filename, buf);
  return buf;
}

// Stored documents are never deleted (decided by the Society, 2026-12-16): not from Google Drive
// and not from the uploads folder. This used to delete the files of rejected, withdrawn and
// expired applications, of documents replaced on a member's record, and of uploads whose form
// could not be saved; all of them are now kept. Callers still call this where a file is no
// longer needed, so deleting could be switched on again in one place.
async function removeStoredFiles(filenames) {
  const kept = filenames.filter(Boolean);
  if (kept.length) console.log(`[UPLOAD] Kept ${kept.length} file(s) that are no longer used (files are never deleted).`);
}

// Uploads that were already saved (file.filename set) but are not used after all: kept, like
// every stored file (see removeStoredFiles). Unsaved ones are only in memory.
async function removeUploaded(files) {
  await removeStoredFiles(Object.values(files).map((f) => f.filename));
}

// Sends a stored document ({ filename, mimeType }) as the response.
async function sendStoredFile(res, doc, { cacheControl = "private, no-store", onMissing } = {}) {
  const buf = await readStoredFile(doc && doc.filename);
  if (!buf) return onMissing ? onMissing() : res.status(404).end();
  res.setHeader("Content-Type", doc.mimeType || "application/octet-stream");
  res.setHeader("Cache-Control", cacheControl);
  res.send(buf);
}

// A copy of a saved document under a new name, shaped like a checked upload, so each record
// owns its own file. null when the file is missing.
async function copyStoredFile(doc) {
  if (!doc || !doc.filename) return null;
  const buffer = await readStoredFile(doc.filename);
  if (!buffer) return null;
  return { buffer, originalname: doc.originalName, mimetype: doc.mimeType, size: doc.size };
}

module.exports = {
  memberUpload,
  pickFiles,
  checkFileContents,
  saveUploads,
  storeBuffer,
  toStoredFile,
  readStoredFile,
  sendStoredFile,
  removeStoredFiles,
  removeUploaded,
  copyStoredFile,
  isDriveName,
  localPath,
  DOCUMENT_FIELDS,
  isDocumentField,
  MAX_FILE_MB,
};
