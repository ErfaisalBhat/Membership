const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const { removeSignatureBackground, hasSharp } = require("./signatureImage");

const UPLOAD_DIR = path.resolve(__dirname, "..", process.env.UPLOAD_DIR || "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const IMAGE = ["image/jpeg", "image/png"];
const IMAGE_OR_PDF = [...IMAGE, "application/pdf"];

const DOCUMENT_FIELDS = {
  photo: { label: "Passport size photograph", types: IMAGE },
  signature: { label: "Signature", types: IMAGE },
  idProof: { label: "Valid ID card", types: IMAGE_OR_PDF },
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
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString("hex") + (EXT[file.mimetype] || "")),
  }),
  limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 3, fields: 5 },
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

// Also turns a valid JPG signature into a PNG (see signatureToPng).
async function checkFileContents(files) {
  const errors = {};
  for (const [key, file] of Object.entries(files)) {
    const expected = MAGIC[file.mimetype];
    const fh = await fs.promises.open(file.path, "r");
    try {
      const buf = Buffer.alloc(4);
      await fh.read(buf, 0, 4, 0);
      if (!expected || !expected.every((b, i) => buf[i] === b)) {
        errors[`documents.${key}`] = `${DOCUMENT_FIELDS[key].label} is not a valid ${file.mimetype.split("/")[1].toUpperCase()} file.`;
      }
    } finally {
      await fh.close();
    }
  }
  if (files.signature && !errors["documents.signature"]) await cleanSignature(files.signature);
  return errors;
}

// Signatures (member's or Secretary's, JPG or PNG) are saved as a PNG with the background
// removed; the uploaded file is deleted. The file object is updated in place, so everything after
// this uses the PNG. Without the "sharp" package (or if it fails) the upload is kept as it is.
async function cleanSignature(file) {
  const png = await removeSignatureBackground(file.path);
  if (!png) {
    if (!hasSharp()) console.warn('[UPLOAD] Signature kept as uploaded: the "sharp" package is not installed (run npm install).');
    return;
  }
  const filename = crypto.randomBytes(16).toString("hex") + ".png";
  const target = filePath(filename);
  try {
    await fs.promises.writeFile(target, png);
  } catch (err) {
    console.error("[UPLOAD] Could not save the cleaned signature, keeping the upload:", err.message);
    return;
  }
  await fs.promises.unlink(file.path).catch(() => {});
  Object.assign(file, {
    filename,
    path: target,
    mimetype: "image/png",
    size: png.length,
    originalname: String(file.originalname || "signature").replace(/\.(jpe?g|png)$/i, "") + ".png",
  });
}

function toStoredFile(file) {
  return { filename: file.filename, originalName: file.originalname, mimeType: file.mimetype, size: file.size };
}

function filePath(filename) {
  // Stored names are random hex + extension; basename() guards against traversal anyway.
  return path.join(UPLOAD_DIR, path.basename(filename));
}

async function removeStoredFiles(filenames) {
  await Promise.all(
    filenames.filter(Boolean).map((f) => fs.promises.unlink(filePath(f)).catch(() => {}))
  );
}

async function removeUploaded(files) {
  await removeStoredFiles(Object.values(files).map((f) => f.filename));
}

// A copy of a saved document under a new name, shaped like an uploaded file (multer), so it
// goes through the same checks and clean-up. Each record then owns its own file. null when
// the file is missing on disk.
async function copyStoredFile(doc) {
  if (!doc || !doc.filename) return null;
  const filename = crypto.randomBytes(16).toString("hex") + path.extname(path.basename(doc.filename));
  try {
    await fs.promises.copyFile(filePath(doc.filename), filePath(filename));
  } catch {
    return null;
  }
  return { filename, path: filePath(filename), originalname: doc.originalName, mimetype: doc.mimeType, size: doc.size };
}

module.exports = {
  memberUpload,
  pickFiles,
  checkFileContents,
  toStoredFile,
  filePath,
  removeStoredFiles,
  removeUploaded,
  copyStoredFile,
  DOCUMENT_FIELDS,
  isDocumentField,
  MAX_FILE_MB,
};
