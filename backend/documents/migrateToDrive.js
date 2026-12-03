// Moves documents saved on this server (the uploads folder) to Google Drive, once, after Drive
// is switched on:
//
//   npm run drive-migrate                  copy to Drive and point the records at the copies
//   npm run drive-migrate -- --delete-local   ...and then delete each file from the server
//
// Safe to run again: files already on Drive are skipped. Each file is uploaded first and the
// records are changed only after that, so a stop half-way loses nothing.

require("dotenv").config({ quiet: true });
const fs = require("fs");
const mongoose = require("mongoose");
const connectDB = require("../config/db");
const Member = require("../members/Member");
const Application = require("../join/Application");
const Setting = require("../settings/Setting");
const drive = require("./drive");
const { storeBuffer, isDriveName, localPath, DOCUMENT_FIELDS } = require("./upload");

const DELETE_LOCAL = process.argv.includes("--delete-local");
const KINDS = Object.keys(DOCUMENT_FIELDS);

async function main() {
  const problem = drive.driveProblem();
  if (problem) throw new Error(`Google Drive is not set up: ${problem}`);
  await connectDB();

  // Every local file and what it is, for its name in Drive: filename -> { name, mimeType, folder }
  const files = new Map();
  const add = (filename, info) => {
    if (filename && !isDriveName(filename) && !files.has(filename)) files.set(filename, info);
  };
  const extOf = (f) => (f.endsWith(".png") ? "image/png" : f.endsWith(".pdf") ? "application/pdf" : "image/jpeg");

  for (const m of await Member.find({}).select("name membershipId documents secretarySignature").lean()) {
    for (const k of KINDS) {
      const d = m.documents && m.documents[k];
      if (d && d.filename) add(d.filename, { name: `${m.membershipId} ${m.name} - ${DOCUMENT_FIELDS[k].label}`, mimeType: d.mimeType || extOf(d.filename), folder: "Documents" });
    }
    add(m.secretarySignature, { name: `Secretary signature (${m.secretarySignature})`, mimeType: extOf(m.secretarySignature), folder: "Secretary Signatures" });
  }
  for (const a of await Application.find({}).select("name email documents").lean()) {
    for (const k of KINDS) {
      const d = a.documents && a.documents[k];
      if (d && d.filename) add(d.filename, { name: `Application ${a.name} (${a.email}) - ${DOCUMENT_FIELDS[k].label}`, mimeType: d.mimeType || extOf(d.filename), folder: "Documents" });
    }
  }
  const setting = await Setting.findOne({ key: "secretarySignature" }).lean();
  const current = setting && setting.value && setting.value.filename;
  add(current, { name: "Secretary signature (current)", mimeType: extOf(current || ""), folder: "Secretary Signatures" });

  console.log(`${files.size} file(s) on this server to move to Google Drive.`);
  let moved = 0;
  let missing = 0;
  for (const [filename, info] of files) {
    let buf;
    try {
      buf = await fs.promises.readFile(localPath(filename));
    } catch {
      console.warn(`  missing on the server, skipped: ${filename}`);
      missing++;
      continue;
    }
    const gd = await storeBuffer(buf, info);
    for (const Model of [Member, Application]) {
      for (const k of KINDS) {
        await Model.updateMany({ [`documents.${k}.filename`]: filename }, { $set: { [`documents.${k}.filename`]: gd } });
      }
    }
    await Member.updateMany({ secretarySignature: filename }, { $set: { secretarySignature: gd } });
    await Setting.updateOne({ key: "secretarySignature", "value.filename": filename }, { $set: { "value.filename": gd } });
    if (DELETE_LOCAL) await fs.promises.unlink(localPath(filename)).catch(() => {});
    moved++;
    console.log(`  ${moved}/${files.size} ${info.name}`);
  }
  console.log(`Done: ${moved} moved, ${missing} missing.${DELETE_LOCAL ? "" : " Files on the server were kept (run with --delete-local to remove them)."}`);
  console.log("Restart the app (pm2 restart membership) so it loads the new Secretary signature location.");
}

main()
  .catch((err) => {
    console.error("Migration stopped:", err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
