// Brings the Society's earlier members into the portal from a CSV file, one plan per file, keeping
// the membership IDs they already have. No email is sent, to anyone.
//
//   npm run import-life -- /path/to/life-members.csv              checks the file, saves nothing
//   npm run import-life -- /path/to/life-members.csv --save       saves the members
//   npm run import-annual -- /path/to/annual-members.csv [--save] the same for Annual members
//   npm run import-conference -- /path/to/file.csv [--save]       the same for Conference members
//
// The first row holds the headings: Membership ID, Name, Email, Date of Joining, and if you have
// them Mobile and Date of Birth. Dates are day/month/year. Other columns are ignored.
//
// Imported members are in the public members directory at once and can log in with their email.
// They are "re-KYC pending" (Member.kycPending) whatever their joining date: after login they can
// only do the steps in members/importSteps.js. Annual and Conference members first pay the renewal fee; then
// DigiLocker fills in their details; then they upload their signature and ID card. Only then is
// their membership card emailed. These memberships are valid for 12 months from the date of
// joining, so older ones are imported as expired, until they pay.
//
// Rows that cannot be imported are listed with the reason, also in "<file>-problems.csv" next to
// the file. The same file can be run again after corrections: members who have not verified yet
// are updated (name, email, mobile, dates), the ones who have are never touched.
//
// The file has members' personal details: keep it outside the project folder and delete it from
// the server afterwards.
require("dotenv").config({ quiet: true });
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const connectDB = require("../config/db");
const Member = require("./Member");
const Application = require("../join/Application");
const { normalizeMembershipId, membershipIdProblem } = require("./membershipId");
const { normalizeEmail, isValidEmail, normalizeMobile } = require("./validateMember");
const { personNameCase, withoutTitles } = require("../shared/nameCase");
const { parseDateOnly, todayIST, isoDate, computeExpiry } = require("../shared/dates");
const { MEMBERSHIP_TYPES } = require("../config/membership");
const { cell } = require("../shared/csv");
const { loadSecretarySignature, currentSecretarySignature } = require("../settings/secretarySignature");

// The plan of the file, from the npm command (package.json).
const PLANS = { life: "LIFE", annual: "ANNUAL", conference: "CONFERENCE" };

// Headings, written in small letters without spaces or symbols.
const COLUMNS = {
  membershipId: ["membershipid", "membershipno", "membershipnumber", "memberid", "memberno", "membernumber", "lifemembershipid", "lifemembershipno", "lifemembershipnumber", "lmno", "lmid", "annualmembershipid", "annualmembershipno", "annualmembershipnumber", "amno", "amid", "conferencemembershipid", "conferencemembershipno", "conferencemembershipnumber", "cmno", "cmid", "id"],
  name: ["name", "membername", "fullname", "nameofmember", "nameofthemember"],
  email: ["email", "emailid", "emailaddress", "mail", "mailid"],
  joinDate: ["dateofjoining", "joiningdate", "joindate", "joined", "doj", "dateofmembership", "membershipdate", "membersince", "dateofregistration", "registrationdate"],
  mobile: ["mobile", "mobileno", "mobilenumber", "phone", "phoneno", "phonenumber", "contact", "contactno", "contactnumber", "whatsapp", "whatsappno", "whatsappnumber"],
  dob: ["dateofbirth", "dob", "birthdate"],
};
const REQUIRED = { membershipId: "Membership ID", name: "Name", email: "Email", joinDate: "Date of Joining" };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// ---------- Reading the file ----------

// Excel saves "CSV UTF-8" or, for the plain "CSV" type, the older Windows character set.
function decode(buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

// CSV text -> [{ line, cells }]. Cells may be quoted and hold commas, quotes ("") and new lines.
function parseCsv(text) {
  const first = text.split(/\r?\n/, 1)[0];
  const delimiter = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [];
  let cells = [];
  let value = "";
  let quoted = false;
  let line = 1;
  let startLine = 1;
  const endRow = () => {
    cells.push(value.trim());
    if (cells.some(Boolean)) rows.push({ line: startLine, cells });
    cells = [];
    value = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\n") line++;
    if (quoted) {
      if (c !== '"') value += c;
      else if (text[i + 1] === '"') value += text[++i];
      else quoted = false;
    } else if (c === '"' && !value.trim()) {
      quoted = true;
      value = "";
    } else if (c === delimiter) {
      cells.push(value.trim());
      value = "";
    } else if (c === "\n") {
      endRow();
      startLine = line;
    } else if (c !== "\r") value += c;
  }
  endRow();
  return rows;
}

const headingKey = (s) => s.toLowerCase().replace(/[^a-z]/g, "");

// Which column is which: { membershipId: 0, name: 1, … } from a heading row.
function columnsOf(cells) {
  const keys = cells.map(headingKey);
  const at = {};
  for (const [field, names] of Object.entries(COLUMNS)) {
    const i = keys.findIndex((k) => names.includes(k));
    if (i !== -1) at[field] = i;
  }
  return at;
}

// "05/03/2015", "5-3-15", "05-Mar-2015", "2015-03-05" -> Date; null when it is not a date.
// "month-first" for 03/25/2015: Excel saved the dates as month/day/year.
function parseDate(value) {
  const v = value.replace(/\s+\d{1,2}:\d{2}(:\d{2})?(\s*[ap]m)?$/i, "").trim();
  const year = (y) => (y.length === 4 ? Number(y) : 2000 + Number(y) > todayIST().getUTCFullYear() ? 1900 + Number(y) : 2000 + Number(y));
  const build = (y, m, d) => parseDateOnly(`${year(y)}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(v);
  if (m) return build(m[1], m[2], m[3]);
  m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})$/.exec(v);
  if (m) return Number(m[2]) > 12 && Number(m[2]) <= 31 && Number(m[1]) <= 12 ? "month-first" : build(m[3], m[2], m[1]);
  m = /^(\d{1,2})(?:st|nd|rd|th)?[-/., ]*([a-z]{3,9})[-/., ]*(\d{4}|\d{2})$/i.exec(v);
  const month = m ? MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1 : 0;
  return month ? build(m[3], month, m[1]) : null;
}

const showDate = (d) => (d ? `${isoDate(d).slice(8)} ${MONTHS[d.getUTCMonth()].replace(/^./, (c) => c.toUpperCase())} ${d.getUTCFullYear()}` : "-");

class FileProblem extends Error {}

// The file's members: [{ line, cells, membershipId, name, email, joinDate, whatsapp, dob, problems, notes }]
function readMembers(file, type) {
  if (/\.xlsx?$/i.test(file)) throw new FileProblem('This is an Excel file. In Excel choose File > Save As > "CSV UTF-8 (Comma delimited)" and use that file.');
  if (!fs.existsSync(file)) throw new FileProblem(`File not found: ${file}`);
  const rows = parseCsv(decode(fs.readFileSync(file)));
  // A title may stand above the headings.
  const headingAt = rows.slice(0, 10).findIndex((r) => ["membershipId", "name"].every((f) => f in columnsOf(r.cells)));
  if (headingAt === -1) {
    throw new FileProblem(`The heading row was not found. The first row must have these headings: ${Object.values(REQUIRED).join(", ")} (and Mobile, Date of Birth if you have them).`);
  }
  const heading = rows[headingAt].cells;
  const at = columnsOf(heading);
  const missing = Object.keys(REQUIRED).filter((f) => !(f in at));
  if (missing.length) throw new FileProblem(`These columns are missing: ${missing.map((f) => REQUIRED[f]).join(", ")}. Found: ${heading.filter(Boolean).join(", ")}.`);

  const members = rows.slice(headingAt + 1).map(({ line, cells }) => {
    const get = (f) => (f in at ? cells[at[f]] || "" : "");
    const problems = [];
    const notes = [];

    const membershipId = normalizeMembershipId(get("membershipId"));
    if (!membershipId) problems.push("No membership ID");
    else if (membershipIdProblem(membershipId)) problems.push(`Membership ID "${membershipId}": ${membershipIdProblem(membershipId)}`);
    // The wrong file for this command would give everyone in it the wrong plan.
    const other = Object.values(MEMBERSHIP_TYPES).find((t) => t !== MEMBERSHIP_TYPES[type] && new RegExp(`^${t.idPrefix}\\d+$`).test(membershipId));
    if (other) problems.push(`${membershipId} is an ID of a ${other.label}, not of a ${MEMBERSHIP_TYPES[type].label}`);

    // Saved without Dr., Er., Mr. … "Late" is not dropped: the person would become an active member.
    const name = personNameCase(withoutTitles(get("name")));
    const titleRemoved = name !== personNameCase(get("name"));
    if (/^[\s(]*late[\s).]|\(\s*late\.?\s*\)/i.test(get("name"))) problems.push('The name says "Late", so the member was left out');
    else if (!name) problems.push("No name");
    else if (name.length > 120) problems.push("The name is longer than 120 characters");

    const email = normalizeEmail(get("email"));
    if (!email) problems.push("No email (the member could not log in)");
    else if (!isValidEmail(email)) problems.push(`The email "${email}" is not valid`);

    const date = (f, label) => {
      const parsed = parseDate(get(f));
      if (parsed === "month-first") {
        throw new FileProblem(
          `Row ${line}: ${label} "${get(f)}" is month/day/year, so the other dates in the file would be read wrongly too. In Excel, format the date columns as dd-mm-yyyy, save the CSV again and rerun.`
        );
      }
      return parsed;
    };
    const joinDate = date("joinDate", "the date of joining");
    if (!get("joinDate")) problems.push("No date of joining");
    else if (!joinDate) problems.push(`The date of joining "${get("joinDate")}" is not a full date (day/month/year)`);
    else if (joinDate > todayIST()) problems.push(`The date of joining ${showDate(joinDate)} is in the future`);

    // Not needed to import: a wrong value is left out, Aadhaar fills it in later.
    let whatsapp = normalizeMobile(get("mobile"));
    if (whatsapp && !/^[6-9]\d{9}$/.test(whatsapp)) {
      notes.push(`mobile "${get("mobile")}" left out (not a 10-digit Indian mobile number)`);
      whatsapp = "";
    }
    let dob = date("dob", "the date of birth");
    if (get("dob") && (!dob || dob >= todayIST())) {
      notes.push(`date of birth "${get("dob")}" left out (not a valid date)`);
      dob = null;
    }
    return { line, cells, membershipId, name, written: get("name"), titleRemoved, email, joinDate, whatsapp, dob, problems, notes };
  });

  // The same ID or email twice in the file: none of them is imported, the office decides.
  for (const [field, label] of [["membershipId", "membership ID"], ["email", "email"]]) {
    const lines = new Map();
    for (const m of members) if (m[field]) lines.set(m[field], [...(lines.get(m[field]) || []), m.line]);
    for (const m of members) {
      const others = (lines.get(m[field]) || []).filter((l) => l !== m.line);
      if (others.length) m.problems.push(`The same ${label} is also in row ${others.join(", ")}`);
    }
  }
  return { heading, members };
}

// ---------- Comparing with the portal ----------

// Sorts the rows into new members, imported ones still to verify (updated), and ones already
// verified (left alone); rows that clash with the portal get a problem.
async function compare(rows, type) {
  const saved = await Member.find({}, "membershipId membershipType planHistory.membershipId email source kycPending").lean();
  const byId = new Map(saved.map((m) => [m.membershipId, m]));
  const byEmail = new Map(saved.map((m) => [m.email, m]));
  const retired = new Set(saved.flatMap((m) => (m.planHistory || []).map((p) => p.membershipId)));
  const applying = new Set((await Application.find({ status: { $in: Application.OPEN_STATUSES } }, "email").lean()).map((a) => a.email));

  const result = { create: [], update: [], verified: [] };
  for (const row of rows) {
    const current = byId.get(row.membershipId);
    if (current && current.source === "IMPORT" && current.membershipType === type && !current.kycPending) {
      row.problems = [];
      row.notes = [];
      result.verified.push(row);
      continue;
    }
    const mine = current && current.source === "IMPORT" && current.membershipType === type ? current : null;
    if (current && !mine) row.problems.push(`The membership ID ${row.membershipId} already belongs to a member in the portal`);
    if (retired.has(row.membershipId)) row.problems.push(`The membership ID ${row.membershipId} was used before by a plan that was changed`);
    const sameEmail = row.email && byEmail.get(row.email);
    if (sameEmail && (!mine || String(sameEmail._id) !== String(mine._id)) && sameEmail !== current) {
      row.problems.push(`The email already belongs to member ${sameEmail.membershipId} in the portal`);
    }
    if (!sameEmail && applying.has(row.email)) row.problems.push("This person has an open application on the website: finish or cancel it first");
    if (row.problems.length) continue;
    if (mine) result.update.push({ row, id: mine._id });
    else result.create.push(row);
  }
  return result;
}

// The first period, from the date of joining; it counts until a payment is recorded.
function validity(type, joinDate) {
  const expiryDate = computeExpiry(joinDate, MEMBERSHIP_TYPES[type].validityMonths); // null = lifetime
  const expired = !!expiryDate && expiryDate < todayIST();
  return { expiryDate, status: expired ? "EXPIRED" : "ACTIVE", statusReason: expired ? "Membership period ended" : "" };
}

const details = (row) => ({ name: row.name, email: row.email, joinDate: row.joinDate, planStartDate: row.joinDate });

async function saveAll({ create, update }, type) {
  const done = { created: 0, updated: 0 };
  const attempt = async (row, count, save) => {
    try {
      if (await save()) done[count]++;
    } catch (err) {
      row.problems.push(err.code === 11000 ? "The membership ID or email was taken meanwhile" : `Could not be saved: ${err.message}`);
    }
  };
  for (const row of create) {
    await attempt(row, "created", async () => {
      await new Member({
        ...details(row),
        ...validity(type, row.joinDate),
        membershipType: type,
        membershipId: row.membershipId,
        whatsapp: row.whatsapp,
        dob: row.dob,
        source: "IMPORT",
        kycPending: true,
        showInPublicList: true, // in the members directory at once, like every new member
        secretarySignature: currentSecretarySignature(),
      }).save();
      return true;
    });
  }
  for (const { row, id } of update) {
    await attempt(row, "updated", async () => {
      // Only while still pending: they may have verified since the file was checked.
      const member = await Member.findOne({ _id: id, kycPending: true });
      if (!member) return false;
      member.set(details(row));
      if (!member.payments.length && member.status !== "INACTIVE") member.set(validity(type, row.joinDate));
      if (row.whatsapp) member.whatsapp = row.whatsapp;
      if (row.dob) member.dob = row.dob;
      if (!member.isModified()) return false;
      member.kycMismatch = { at: null, nameOnAadhaar: "", last4: "" };
      await member.save();
      return true;
    });
  }
  return done;
}

// ---------- Report ----------

function writeProblems(file, heading, rows) {
  const out = path.join(path.dirname(file), `${path.basename(file, path.extname(file))}-problems.csv`);
  if (!rows.length) {
    fs.rmSync(out, { force: true }); // from an earlier run, now corrected
    return "";
  }
  const lines = [["Reason", "Row", ...heading], ...rows.map((r) => [r.problems.join("; "), r.line, ...r.cells])];
  fs.writeFileSync(out, "\uFEFF" + lines.map((l) => l.map(cell).join(",")).join("\r\n"), { mode: 0o600 });
  return out;
}

async function main() {
  const [plan, ...args] = process.argv.slice(2);
  const type = Object.hasOwn(PLANS, plan || "") ? PLANS[plan] : "";
  if (!type) throw new FileProblem("Usage: npm run import-life -- /path/to/file.csv [--save]   (or import-annual, import-conference)");
  const label = MEMBERSHIP_TYPES[type].label;
  const save = args.includes("--save");
  const unknown = args.filter((a) => a.startsWith("--") && a !== "--save");
  const [given, ...extra] = args.filter((a) => !a.startsWith("--"));
  if (!given || extra.length || unknown.length) {
    throw new FileProblem(
      `${unknown.length ? `Unknown option ${unknown[0]}. ` : ""}Usage: npm run import-${plan} -- /path/to/${plan}-members.csv [--save]\n` +
        `Headings in the file: ${Object.values(REQUIRED).join(", ")} (and Mobile, Date of Birth if you have them).`
    );
  }
  // npm runs this in the backend folder; a relative path is meant from where the command was typed.
  const file = path.resolve(process.env.INIT_CWD || process.cwd(), given);
  const { heading, members } = readMembers(file, type);
  if (!members.length) throw new FileProblem("The file has headings but no members.");

  await connectDB();
  await loadSecretarySignature();
  const planned = await compare(members, type);
  const done = save ? await saveAll(planned, type) : null;

  const problems = members.filter((m) => m.problems.length);
  const noted = members.filter((m) => m.notes.length && !m.problems.length);

  console.log(`\n${members.length} ${label}(s) in the file.`);
  const good = members.filter((m) => !m.problems.length);
  const expired = good.filter((m) => validity(type, m.joinDate).status === "EXPIRED").length;
  if (MEMBERSHIP_TYPES[type].validityMonths && good.length) {
    console.log(`12 months from the date of joining: ${expired} expired, ${good.length - expired} still valid. All pay the renewal fee when they log in.`);
  }
  const sample = good.slice(0, 5);
  if (sample.length && !save) {
    console.log("\nPlease check that the first ones were read correctly:");
    for (const m of sample) console.log(`  ${m.membershipId} | ${m.name} | ${m.email} | joined ${showDate(m.joinDate)} | mobile ${m.whatsapp || "-"} | born ${showDate(m.dob)}`);
  }
  const untitled = members.filter((m) => m.titleRemoved && !m.problems.length);
  if (untitled.length) {
    console.log(`\nTitles (Dr., Er., Mr. ...) removed from ${untitled.length} name(s).`);
    // "MS Gill" may be the initials M.S.: easy to miss, so names left with one word are shown.
    const short = untitled.filter((m) => !m.name.includes(" "));
    if (short.length) console.log("Only one word is left of these. If it was initials, write them with dots (M.S. Gill):");
    for (const m of short) console.log(`  Row ${m.line} ${m.membershipId}: ${m.written} -> ${m.name}`);
  }
  if (noted.length) {
    console.log("\nImported without some details:");
    for (const m of noted) console.log(`  Row ${m.line} ${m.membershipId}: ${m.notes.join("; ")}`);
  }
  if (problems.length) {
    console.log("\nNOT imported:");
    for (const m of problems) console.log(`  Row ${m.line} ${m.membershipId || "(no ID)"}: ${m.problems.join("; ")}`);
  }
  const out = writeProblems(file, heading, problems);

  console.log("");
  if (save) {
    console.log(`Saved: ${done.created} new ${label}(s), ${done.updated} corrected.`);
  } else {
    console.log(`Ready to save: ${planned.create.length} new ${label}(s). Already imported, corrected if the file differs: ${planned.update.length}.`);
  }
  if (planned.verified.length) console.log(`Already done with re-KYC, not touched: ${planned.verified.length}.`);
  if (problems.length) console.log(`Not imported: ${problems.length}. The list is in ${out}`);
  console.log(save ? "No email was sent." : "NOTHING WAS SAVED (check only). Run the same command with --save at the end to save.");
}

main()
  .catch((err) => {
    console.error(err instanceof FileProblem ? `\n${err.message}` : err);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
