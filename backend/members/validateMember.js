const { isMembershipType, isAdminOnlyType, GENDERS, ID_PROOF_TYPES, PAYMENT_MODES } = require("../config/membership");
const { parseDateOnly, todayIST, ageOn } = require("../shared/dates");
const { AADHAAR_LINE_MAX } = require("../digilocker/aadhaar");
const { normalizePan, panProblem, holderType } = require("../pan/pan");

const EMPTY_PAN = { number: "", verified: false, verifiedAt: null, registeredName: "", panType: "", verificationId: "", provider: "" };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PINCODE_RE = /^[1-9]\d{5}$/;
const MIN_AGE = 18;

// Allowed characters per kind of field (kept in step with frontend/src/shared/inputRules.js).
// Person names and places: letters (any script), spaces and . ' - only — no numbers.
const PERSON_NAME_RE = /^\p{L}[\p{L}\p{M} .'-]*$/u;
// Institution, department, designation: letters, digits and common punctuation, but at
// least one letter (e.g. "Dept. of Physics", "Grade-II", "St. Xavier's College (Autonomous)").
const ORG_TEXT_RE = /^(?=.*\p{L})[\p{L}\p{M}\d .,&'()/:+-]*$/u;
const PERSON_NAME_MSG = "Use letters only (no numbers or symbols).";
const ORG_TEXT_MSG = "Use letters, numbers and . , & ' ( ) / - only.";

// Adds `message` when a filled-in value has characters the field does not allow.
function format(errors, key, value, re, message) {
  if (value && !errors[key] && !re.test(value)) errors[key] = message;
}

const s = (v) => (v == null ? "" : String(v)).trim();

// Names are saved with a capital at the start of each word, whatever was typed:
// "faisal mushtaq bhat" / "FAISAL MUSHTAQ BHAT" -> "Faisal Mushtaq Bhat",
// "a.k. sharma" -> "A.K. Sharma", "d'souza" -> "D'Souza", "ram-kumar" -> "Ram-Kumar".
// Extra spaces are dropped. Letters of other scripts (Hindi …) are left as they are.
function personNameCase(v) {
  return s(v)
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/(^|[\s.'’-])(\p{Ll})/gu, (m, sep, ch) => sep + ch.toUpperCase());
}

// Institution names: only the first letter of each word is made capital; the rest is kept as
// typed, so short forms stay ("indian institute of technology (IIT)" -> "Indian Institute Of
// Technology (IIT)").
function orgNameCase(v) {
  return s(v)
    .replace(/\s+/g, " ")
    .replace(/(^|[\s(/-])(\p{Ll})/gu, (m, sep, ch) => sep + ch.toUpperCase());
}
const yes = (v) => v === true || v === "true" || v === "Yes";

// Accepts 98765 43210, +91 9876543210, 09876543210 ... and returns the 10-digit number.
function normalizeMobile(v) {
  let digits = s(v).replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

function normalizeEmail(v) {
  return s(v).toLowerCase();
}

function isValidEmail(email) {
  return EMAIL_RE.test(email) && email.length <= 150;
}

function required(errors, key, value, message, max = 100) {
  if (!value) errors[key] = message;
  else if (value.length > max) errors[key] = `Must be at most ${max} characters.`;
}

function validatePayment(input, errors, { defaultDate, prefix = "payment" }) {
  const mode = s(input.mode);
  if (!PAYMENT_MODES.includes(mode)) errors[`${prefix}.mode`] = "Select the payment mode.";
  // Waived: nothing was paid, so the amount is 0, there is no reference and no receipt is made.
  const waived = mode === "Waived";
  const amount = waived ? 0 : Number(s(input.amount));
  if (!waived && (s(input.amount) === "" || !Number.isFinite(amount) || amount < 0)) {
    errors[`${prefix}.amount`] = "Enter the amount received.";
  }
  const reference = waived ? "" : s(input.reference);
  if (reference.length > 100) errors[`${prefix}.reference`] = "Must be at most 100 characters.";

  let date = defaultDate;
  if (s(input.date)) {
    date = parseDateOnly(input.date);
    if (!date) errors[`${prefix}.date`] = "Enter a valid date.";
    else if (date > todayIST()) errors[`${prefix}.date`] = "Payment date cannot be in the future.";
  }
  return { amount, mode, reference, date };
}

function validateWhatsapp(input, errors, data) {
  data.whatsapp = normalizeMobile(input.whatsapp);
  if (!/^[6-9]\d{9}$/.test(data.whatsapp)) errors.whatsapp = "Enter a valid 10-digit Indian mobile number.";
}

// Address lines are 30 characters, but an address taken from Aadhaar (DigiLocker) is kept
// whole, so verified people may have lines up to AADHAAR_LINE_MAX.
function validateAddress(input, errors, data, { aadhaarVerified = false } = {}) {
  const lineMax = aadhaarVerified ? AADHAAR_LINE_MAX : 30;
  const a = input.address || {};
  data.address = {
    line1: s(a.line1),
    line2: s(a.line2),
    city: s(a.city),
    state: s(a.state),
    pincode: s(a.pincode),
  };
  required(errors, "address.line1", data.address.line1, "Address line 1 is required.", lineMax);
  if (data.address.line2.length > lineMax) errors["address.line2"] = `Must be at most ${lineMax} characters.`;
  required(errors, "address.city", data.address.city, "City is required.", 60);
  // A city taken from Aadhaar is kept as Aadhaar has it.
  if (!aadhaarVerified) format(errors, "address.city", data.address.city, PERSON_NAME_RE, PERSON_NAME_MSG);
  required(errors, "address.state", data.address.state, "Select state.", 60);
  if (!PINCODE_RE.test(data.address.pincode)) errors["address.pincode"] = "Enter a valid 6-digit PIN code.";
}

function validateAffiliation(input, errors, data) {
  data.affiliated = yes(input.affiliated);
  const af = input.affiliation || {};
  data.affiliation = { institution: "", department: "", designation: "", state: "" };
  if (!data.affiliated) return;

  data.affiliation.institution = s(af.institution);
  required(errors, "affiliation.institution", data.affiliation.institution, "University / institution / organization is required.", 150);
  data.affiliation.department = s(af.department);
  required(errors, "affiliation.department", data.affiliation.department, "Department is required.");
  data.affiliation.state = s(af.state);
  required(errors, "affiliation.state", data.affiliation.state, "Select state.", 60);
  data.affiliation.designation = s(af.designation);
  required(errors, "affiliation.designation", data.affiliation.designation, "Designation is required.");
  for (const k of ["institution", "department", "designation"]) {
    format(errors, `affiliation.${k}`, data.affiliation[k], ORG_TEXT_RE, ORG_TEXT_MSG);
  }
}

/**
 * Validates the full member form.
 *
 * mode "admin":  the admin's add/edit form (joining date and first payment on add).
 * mode "public": the website join form (joining date = today, no payment, terms must be accepted).
 *
 * files: newly uploaded files keyed by field; existing: the saved record when editing
 * (the membership type can't change on edit). Returns { data, errors } — errors is keyed
 * by field path, e.g. "address.pincode".
 */
// aadhaarVerified: the join form was filled from Aadhaar through DigiLocker, so the ID proof
// is Aadhaar and no ID proof upload is needed.
function validateMember(input, { files = {}, existing = null, mode = "admin", aadhaarVerified = false } = {}) {
  const errors = {};
  const data = {};
  const isNew = !existing;
  // Also when the admin edits someone who joined through DigiLocker: they have no ID proof
  // upload and may have a long Aadhaar address.
  aadhaarVerified = aadhaarVerified || !!(existing && existing.aadhaar && existing.aadhaar.verified);

  const type = isNew ? s(input.membershipType) : existing.membershipType;
  if (!isMembershipType(type)) errors.membershipType = "Select a membership type.";
  // Honorary / Emeritus are conferred by the Society: only the admin can register them.
  else if (mode === "public" && isAdminOnlyType(type)) errors.membershipType = "This membership is conferred by the Society and cannot be applied for.";
  data.membershipType = type;
  const isInstitution = type === "INSTITUTIONAL";

  // Basic credentials
  data.name = isInstitution ? orgNameCase(input.name) : personNameCase(input.name);
  required(errors, "name", data.name, isInstitution ? "Institution name is required." : "Name is required.", 120);
  // Names taken from Aadhaar (DigiLocker) are kept exactly as Aadhaar has them.
  if (isInstitution) format(errors, "name", data.name, ORG_TEXT_RE, ORG_TEXT_MSG);
  else if (!aadhaarVerified) format(errors, "name", data.name, PERSON_NAME_RE, PERSON_NAME_MSG);

  data.email = normalizeEmail(input.email);
  if (!isValidEmail(data.email)) errors.email = "Enter a valid email address.";

  validateWhatsapp(input, errors, data);

  if (isInstitution) {
    data.contactPerson = personNameCase(input.contactPerson);
    required(errors, "contactPerson", data.contactPerson, "Name of the authorized contact person is required.");
    format(errors, "contactPerson", data.contactPerson, PERSON_NAME_RE, PERSON_NAME_MSG);
    Object.assign(data, { motherName: "", fatherName: "", gender: "", dob: null });

    // Organisational PAN only. An unchanged PAN keeps its verification; a new one is unverified
    // (the join route marks it verified when it came from a PAN check).
    const number = normalizePan(input.pan);
    const old = existing && existing.pan ? (existing.pan.toObject ? existing.pan.toObject() : existing.pan) : null;
    // Institutions added before PAN was asked for can still be edited without one.
    const panOptional = !isNew && !(old && old.number) && !number;
    const panError = panOptional ? "" : panProblem(number);
    if (panError) errors.pan = panError;
    data.pan = old && old.number === number ? { ...EMPTY_PAN, ...old } : { ...EMPTY_PAN, number, panType: number.length === 10 ? holderType(number) : "" };
  } else {
    data.contactPerson = "";
    data.pan = { ...EMPTY_PAN };
    data.motherName = personNameCase(input.motherName);
    required(errors, "motherName", data.motherName, "Mother's name is required.");
    format(errors, "motherName", data.motherName, PERSON_NAME_RE, PERSON_NAME_MSG);
    data.fatherName = personNameCase(input.fatherName);
    required(errors, "fatherName", data.fatherName, "Father's / Husband's name is required.");
    if (!aadhaarVerified) format(errors, "fatherName", data.fatherName, PERSON_NAME_RE, PERSON_NAME_MSG);
    data.gender = s(input.gender);
    if (!GENDERS.includes(data.gender)) errors.gender = "Select gender.";
    data.dob = parseDateOnly(input.dob);
    if (!data.dob) errors.dob = "Enter a valid date of birth.";
    else if (ageOn(data.dob, todayIST()) < MIN_AGE) errors.dob = `Member must be at least ${MIN_AGE} years old.`;
  }

  validateAddress(input, errors, data, { aadhaarVerified });
  validateAffiliation(input, errors, data);

  // Documents
  if (isInstitution) {
    // Not asked from institutions; ones registered when it was keep what they chose.
    data.idProofType = (existing && existing.idProofType) || "";
  } else {
    data.idProofType = aadhaarVerified ? "Aadhaar" : s(input.idProofType);
    if (!ID_PROOF_TYPES.includes(data.idProofType)) errors.idProofType = "Select the type of ID card.";
  }

  // Institutions upload no photograph or signature.
  const needed = [...(isInstitution ? [] : ["photo", "signature"]), ...(aadhaarVerified ? [] : ["idProof"])];
  for (const key of needed) {
    const hasExisting = existing && existing.documents && existing.documents[key] && existing.documents[key].filename;
    if (!files[key] && !hasExisting) errors[`documents.${key}`] = "This document is required.";
  }
  // Institutions registered before these were asked for can still be edited without them.
  if (isInstitution && isNew) {
    for (const key of ["registrationCertificate", "boardResolution"]) {
      if (!files[key]) errors[`documents.${key}`] = "This document is required.";
    }
  }

  // Every new member is listed in the public members directory (name, ID, type, status and
  // joining date only). The admin can still take one off it on the Edit member form.
  data.showInPublicList = isNew ? true : yes(input.showInPublicList);

  if (mode === "public") {
    if (!yes(input.acceptTerms)) errors.acceptTerms = "Please read and accept the terms to continue.";
    return { data, errors };
  }

  data.remarks = s(input.remarks);
  if (data.remarks.length > 500) errors.remarks = "Must be at most 500 characters.";

  // Joining date and first payment are only set when the admin creates the member.
  if (isNew) {
    data.joinDate = todayIST();
    if (s(input.joinDate)) {
      data.joinDate = parseDateOnly(input.joinDate);
      if (!data.joinDate) errors.joinDate = "Enter a valid date.";
      else if (data.joinDate > todayIST()) errors.joinDate = "Date of joining cannot be in the future.";
    }
    // Honorary / Emeritus are conferred free: no payment is asked for (recorded as waived, no receipt).
    data.payment = isAdminOnlyType(type)
      ? { amount: 0, mode: "Waived", reference: "", date: data.joinDate }
      : validatePayment(input.payment || {}, errors, { defaultDate: data.joinDate });
  }

  return { data, errors };
}

// What a member may change themselves from their account page.
// Name, email, date of birth, photo and documents can only be changed by the office.
function validateSelfUpdate(input, member) {
  const errors = {};
  const data = {};
  validateWhatsapp(input, errors, data);
  validateAddress(input, errors, data, { aadhaarVerified: !!(member.aadhaar && member.aadhaar.verified) });
  validateAffiliation(input, errors, data);
  // The directory listing is set by the office, not changed from the member's account page.
  return { data, errors };
}

module.exports = {
  validateMember,
  validatePayment,
  validateSelfUpdate,
  normalizeEmail,
  isValidEmail,
};
