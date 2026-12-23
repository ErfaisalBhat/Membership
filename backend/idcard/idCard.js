const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");
const QRCode = require("qrcode");
const { MEMBERSHIP_TYPES, ORG_NAME, FRONTEND_URL } = require("../config/membership");
const { dottedDate, addMonths, addDays } = require("../shared/dates");
const { readStoredFile } = require("../documents/upload");
const { DEFAULT_IMAGE: DEFAULT_SECRETARY_SIGNATURE } = require("../settings/secretarySignature");
const { removeSignatureBackground } = require("../documents/signatureImage");
const { keepIdCardCopy } = require("./cardStore");

// Standard ID card size (CR80): 85.6 x 54 mm. Page 1 = front, page 2 = back.
//
// Design: "ASSSR Academic Membership ID Card" (324 x 204 px boards). Every size and position
// below is the design's pixel value times 0.75 (324 px = 243 pt). A thin maroon border with a
// gold one inside it, the Society's header and a navy rule; photo, plan badge, period and the
// member's details on the front with both signatures at the bottom; validity, QR code (opens the
// verify page), address and the instructions on the back. A faint logo sits behind the front.
//
// The header (logo, Hindi and English names) and the Secretary's signature are images in
// ./assets (PDFKit cannot lay out Devanagari text), as is the logo used for the watermark.
const W = 243;
const H = 153;
const S = 0.75; // design px -> pt

const NAVY = "#1F3A5F";
const MAROON = "#7A1F1F";
const GOLD = "#B8862B";
const TEXT = "#1A1A1A";
const LABEL = "#444444";
const MUTED = "#555555";
const RULE = "#777777";
const PHOTO_BORDER = "#BFBFBF";
const PHOTO_BG = "#F4F4F4";
// Tahoma, from ./assets/fonts (copied from Windows; Linux servers don't have it).
// If a font file is missing the card falls back to PDFKit's built-in Helvetica.
const fontFile = (name, fallback) => {
  const p = path.join(__dirname, "assets", "fonts", name);
  return fs.existsSync(p) ? p : fallback;
};
const REGULAR = fontFile("tahoma.ttf", "Helvetica");
const BOLD = fontFile("tahomabd.ttf", "Helvetica-Bold");
// Text placed by its baseline near the bottom edge would otherwise make PDFKit start a new
// page; a text box with a height never does.
const NO_PAGE_BREAK = H;

const ASSETS = path.join(__dirname, "assets");
const asset = (name) => fs.readFileSync(path.join(ASSETS, name));
// The Society's banner with all its logos, as on finance.asssr.org (header-CUPZrRMA.webp, as PNG).
const HEADER = asset("header-banner.png");
const LOGO = asset("logo.png");
// The Secretary's signature is the one stored on the member (see settings/secretarySignature.js).

const RETURN_ADDRESS = "Secretary, ASSSR, Flat No. 1 U/G House No. 677/16 Ashok Vatika Deoli New Delhi - 110080.";

function verifyUrl(member) {
  return `${FRONTEND_URL}/verify/${member.verifyToken}`;
}

// buf: the image bytes (or null). fill: true (the photo) fills the whole area, cropping what
// sticks out. Otherwise (the signature) the image is shrunk to fit inside the area.
function drawImage(doc, buf, x, y, w, h, { fill = false, valign = "center" } = {}) {
  if (!buf) return false;
  try {
    if (fill) {
      doc.save();
      doc.rect(x, y, w, h).clip();
      doc.image(buf, x, y, { cover: [w, h], align: "center", valign: "center" });
      doc.restore();
    } else {
      doc.image(buf, x, y, { fit: [w, h], align: "center", valign });
    }
    return true;
  } catch (err) {
    console.error("[ID CARD] Could not draw image:", err.message);
    return false;
  }
}

// One line of text with its baseline at y. x is the left edge, or the right edge / centre for
// align "right" / "center". Text wider than `width` gets a smaller font (down to minSize), then
// is cut with an ellipsis.
function line(doc, text, x, y, { font = REGULAR, size, color = TEXT, width, minSize = size * 0.75, align = "left", spacing = 0 } = {}) {
  const t = String(text || "");
  const opts = { characterSpacing: spacing };
  doc.font(font);
  let s = size;
  if (width) while (s > minSize && doc.fontSize(s).widthOfString(t, opts) > width) s -= 0.1;
  doc.fontSize(s).fillColor(color);
  const w = width || doc.widthOfString(t, opts) + 0.5;
  const left = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
  doc.text(t, left, y, { width: w, align, baseline: "alphabetic", lineBreak: false, ellipsis: !!width, height: NO_PAGE_BREAK, characterSpacing: spacing });
}

// Maroon outer border with a gold one just inside it.
function cardBorder(doc) {
  doc.roundedRect(5 * S, 5 * S, W - 10 * S, H - 10 * S, 7 * S).lineWidth(S).stroke(MAROON);
  doc.roundedRect(7 * S, 7 * S, W - 14 * S, H - 14 * S, 5 * S).lineWidth(S).stroke(GOLD);
}

// "2026-27" for the current period of a membership that expires; empty for Life.
function periodLabel(member) {
  const type = MEMBERSHIP_TYPES[member.membershipType];
  if (!member.expiryDate || !type || !type.validityMonths) return "";
  const to = new Date(member.expiryDate);
  const from = addDays(addMonths(to, -type.validityMonths), 1);
  const a = from.getUTCFullYear();
  const b = to.getUTCFullYear();
  return a === b ? String(a) : `${a}-${String(b).slice(-2)}`;
}

// IDs the member held before plan changes, oldest first (planHistory is kept in that order).
function previousMembershipIds(member) {
  return (member.planHistory || []).map((p) => p.membershipId).filter(Boolean);
}

function addressText(member) {
  const a = member.address || {};
  return [a.line1, a.line2, a.city, a.state, a.pincode, "India"].map((s) => String(s || "").trim()).filter(Boolean).join(", ");
}

// A signature line with its label(s) centred under it. lineY = the rule; labels below it.
function signatureBlock(doc, x, lineY, labels) {
  const w = 84 * S;
  doc.moveTo(x, lineY).lineTo(x + w, lineY).lineWidth(S).stroke(RULE);
  labels.forEach(([text, font, size, color], i) => {
    line(doc, text, x + w / 2, lineY + 6.2 + i * 5.3, { font, size, color, width: w, align: "center" });
  });
}

// images: { photo, member, secretary } image Buffers; signature backgrounds already removed (loadImages).
function drawFront(doc, member, images) {
  const signatures = images;
  const institutional = member.membershipType === "INSTITUTIONAL";
  // Institutions upload no photograph or signature: their card has no photo box or signature
  // line. Those registered when both were still asked for keep them on the card.
  const has = (key) => !!(member.documents && member.documents[key] && member.documents[key].filename);
  const showPhoto = !institutional || has("photo");
  const showSignature = !institutional || has("signature");
  const type = MEMBERSHIP_TYPES[member.membershipType];

  // Faint logo behind the details
  doc.save();
  doc.opacity(0.07);
  doc.image(LOGO, 168 * S, 70 * S, { fit: [118 * S, 118 * S], align: "center", valign: "center" });
  doc.restore();

  cardBorder(doc);

  const L = 12 * S; // content left edge
  const R = W - 12 * S; // content right edge

  // Header and the navy rule under it
  doc.image(HEADER, L, 11 * S, { fit: [300 * S, 50 * S], align: "center", valign: "center" });
  doc.moveTo(L, 64 * S).lineTo(R, 64 * S).lineWidth(S).stroke(NAVY);

  // Photo
  const px = L;
  const py = 72 * S;
  const pw = 50 * S;
  const ph = 62 * S;
  if (showPhoto && !drawImage(doc, images.photo, px, py, pw, ph, { fill: true })) {
    doc.rect(px, py, pw, ph).fill(PHOTO_BG);
    // Head-and-shoulders outline (the design's 48 x 50 icon drawn 40 x 42, at the bottom)
    const k = (40 / 48) * S;
    doc.save();
    doc.translate(px + (pw - 40 * S) / 2, py + ph - 42 * S).scale(k);
    doc.circle(24, 17, 9).fill("#D6D6D6");
    doc.path("M6 50c0-11 8-19 18-19s18 8 18 19z").fill("#D6D6D6");
    doc.restore();
    line(doc, "PHOTO", px + pw / 2, py + 9 * S, { font: REGULAR, size: 5.5 * S, color: MUTED, align: "center", spacing: 0.4 });
  }
  if (showPhoto) doc.rect(px, py, pw, ph).lineWidth(S).stroke(PHOTO_BORDER);

  // Plan badge and period
  const cx = showPhoto ? px + pw + 9 * S : L; // details column
  const badge = (type ? type.label : member.membershipType).toUpperCase();
  const bSize = 6.5 * S;
  const bSpacing = 0.08 * bSize;
  doc.font(BOLD).fontSize(bSize);
  const bw = doc.widthOfString(badge, { characterSpacing: bSpacing }) + 12 * S;
  const bh = 12 * S;
  doc.roundedRect(cx, py, bw, bh, 2 * S).fill(NAVY);
  line(doc, badge, cx + 6 * S, py + bh / 2 + bSize * 0.36, { font: BOLD, size: bSize, color: "#FFFFFF", spacing: bSpacing });
  const period = periodLabel(member);
  if (period) line(doc, period, R, py + bh / 2 + 8.5 * S * 0.36, { font: BOLD, size: 8.5 * S, align: "right" });

  // Details
  const rows = institutional
    ? [
        ["Institution", member.name, { font: BOLD }],
        ["Contact Person", member.contactPerson, {}],
        ["Membership ID", member.membershipId, { font: BOLD, color: NAVY, spacing: 0.25 }],
      ]
    : [
        ["Name", member.name, { font: BOLD }],
        // "Father's / Husband's Name" is too wide for the 64pt label column.
        ["Father/Husband", member.fatherName, {}],
        ["Date of Birth", member.dob ? dottedDate(member.dob) : "", {}],
        ["Membership ID", member.membershipId, { font: BOLD, color: NAVY, spacing: 0.25 }],
      ];
  const VX = cx + 64 * S + 6 * S;
  const top = py + bh + 6 * S;
  rows
    .filter(([, value]) => value)
    .forEach(([label, value, style], i) => {
      const y = top + 8.5 * S + i * 14.1 * S;
      line(doc, label, cx, y, { font: BOLD, size: 7 * S, color: LABEL });
      line(doc, value, VX, y, { size: 8.5 * S, width: R - VX, minSize: 4.6, ...style });
    });

  // Signatures on one level: the member's bottom left, the Secretary's bottom right. Both rules
  // and the first label of each ("Member's Signature" / "Secretary") line up.
  const sigLine = H - 12 * S - 17 * S;
  if (signatures.member) {
    doc.image(signatures.member, L + 4 * S, sigLine - 19 * S, { fit: [76 * S, 18 * S], align: "center", valign: "bottom" });
  }
  if (showSignature) signatureBlock(doc, L, sigLine, [[institutional ? "Authorized Signature" : "Member's Signature", BOLD, 6.5 * S, TEXT]]);

  const rx = R - 84 * S;
  doc.image(signatures.secretary, rx + 10 * S, sigLine - 19 * S, { fit: [64 * S, 18 * S], align: "center", valign: "bottom" });
  signatureBlock(doc, rx, sigLine, [
    ["Secretary", BOLD, 6.5 * S, TEXT],
    ["Issuing Authority", REGULAR, 6 * S, LABEL],
  ]);
}

async function drawBack(doc, member) {
  cardBorder(doc);

  const L = 13 * S;
  const R = W - 13 * S;
  const T = 12 * S;

  // Right column: Valid Till and the QR code (opens the verify page)
  const colW = 62 * S;
  const colX = R - colW;
  const colC = colX + colW / 2;
  line(doc, "Valid Till", colC, T + 5 * S, { font: BOLD, size: 6 * S, color: LABEL, align: "center" });
  line(doc, member.expiryDate ? dottedDate(member.expiryDate) : "Lifetime", colC, T + 14.5 * S, { font: BOLD, size: 8 * S, color: NAVY, align: "center" });
  const box = 58 * S;
  const boxX = colC - box / 2;
  const boxY = T + 19 * S;
  doc.rect(boxX, boxY, box, box).fill("#FFFFFF");
  doc.rect(boxX, boxY, box, box).lineWidth(S).stroke(PHOTO_BORDER);
  const qr = await QRCode.toBuffer(verifyUrl(member), { margin: 0, width: 400, errorCorrectionLevel: "L", color: { dark: "#000000", light: "#ffffff" } });
  doc.image(qr, boxX + 3 * S, boxY + 3 * S, { width: box - 6 * S, height: box - 6 * S });

  // Left: details
  const VX = L + 80 * S + 6 * S;
  const VW = colX - 10 * S - VX;
  const LS = 7 * S;
  const VS = 8 * S;
  const step = 10 * S + 4 * S;
  const label = (text, y) => line(doc, text, L, y, { font: BOLD, size: LS, color: LABEL });

  let y = T + 7.5 * S;
  // The date the person first joined, and every membership ID they have held: the current one
  // first, then the previous ones (after plan changes, e.g. Conference -> Annual), oldest first.
  label("Date of Membership", y);
  line(doc, dottedDate(member.joinDate), VX, y, { size: VS });
  y += step;
  label("Membership ID/s", y);
  line(doc, [member.membershipId, ...previousMembershipIds(member)].join(", "), VX, y, {
    font: BOLD, size: VS, color: NAVY, spacing: 0.25, width: VW, minSize: 4.6,
  });
  y += step;

  // Address: up to 3 lines; the font shrinks if it needs more.
  const address = addressText(member);
  label("Address", y);
  let s = VS;
  doc.font(REGULAR);
  const lineH = () => doc.fontSize(s).currentLineHeight(true);
  const lines = () => Math.round(doc.fontSize(s).heightOfString(address || " ", { width: VW }) / lineH());
  while (s > 4.4 && lines() > 3) s -= 0.1;
  const n = Math.min(3, Math.max(1, lines()));
  doc.fillColor(TEXT).text(address, VX, y, { width: VW, baseline: "alphabetic", height: 3 * lineH() + 2, ellipsis: true });
  y += (n - 1) * lineH() + step;

  label("Mobile Number", y);
  line(doc, member.whatsapp, VX, y, { size: VS });

  // Navy rule under whichever is lower: the details or the QR code
  const ruleY = Math.max(y + 4 * S, boxY + box) + 5 * S;
  doc.moveTo(L, ruleY).lineTo(R, ruleY).lineWidth(S).stroke(NAVY);

  // Instructions
  line(doc, "INSTRUCTIONS", L, ruleY + 5 * S + 6 * S, { font: BOLD, size: 7 * S, color: NAVY, spacing: 0.4 });
  const items = [
    "This card is issued only for identification and must be produced on demand.",
    "Loss of this card should be reported immediately in writing to the issuing authority and the police.",
    "This card must be surrendered on cessation of membership.",
    "Disciplinary action will be taken in case of misuse of this card.",
    `If found please return this to the ${RETURN_ADDRESS}`,
  ];
  const NX = L;
  const IX = L + 10 * S;
  const IW = R - IX;
  let is = 6.3 * S;
  const lineGap = is * 0.3;
  // Shrink the list a little if it would run past the bottom border.
  const listTop = ruleY + 5 * S + 9 * S;
  const bottom = H - 12 * S;
  const listHeight = () => items.reduce((h, t) => h + doc.font(REGULAR).fontSize(is).heightOfString(t, { width: IW, lineGap }), 0);
  while (is > 3.8 && listTop + listHeight() > bottom) is -= 0.1;
  let iy = listTop;
  items.forEach((t, i) => {
    doc.font(REGULAR).fontSize(is).fillColor(TEXT);
    doc.text(`${i + 1}.`, NX, iy, { width: IX - NX, lineBreak: false, height: NO_PAGE_BREAK });
    doc.text(t, IX, iy, { width: IW, lineGap, height: NO_PAGE_BREAK });
    iy += doc.heightOfString(t, { width: IW, lineGap });
  });
}

// Signature images with the background removed, kept in memory by stored name. A stored file
// never changes (each upload gets a new name), so a cleaned copy stays valid.
const cleanedSignatures = new Map();
const CLEANED_MAX = 300;

async function cleanSignature(key, original) {
  if (cleanedSignatures.has(key)) return cleanedSignatures.get(key);
  if (!original) return null; // missing (or Google Drive could not be reached): not remembered
  const buf = (await removeSignatureBackground(original)) || original; // as uploaded when it cannot be cleaned
  if (cleanedSignatures.size >= CLEANED_MAX) cleanedSignatures.delete(cleanedSignatures.keys().next().value);
  cleanedSignatures.set(key, buf);
  return buf;
}

const storedSignature = async (filename) => (filename ? cleanSignature(filename, await readStoredFile(filename)) : null);

async function loadImages(member) {
  const docs = member.documents || {};
  const [photo, own, secretary] = await Promise.all([
    docs.photo && docs.photo.filename ? readStoredFile(docs.photo.filename) : null,
    storedSignature(docs.signature && docs.signature.filename),
    storedSignature(member.secretarySignature),
  ]);
  return {
    photo,
    member: own,
    secretary: secretary || (await cleanSignature("(default)", DEFAULT_SECRETARY_SIGNATURE)),
  };
}

async function generateIdCard(member) {
  const doc = new PDFDocument({
    size: [W, H],
    margin: 0,
    autoFirstPage: true,
    info: { Title: `Membership Card ${member.membershipId}`, Author: ORG_NAME },
  });
  const chunks = [];
  doc.on("data", (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  drawFront(doc, member, await loadImages(member));
  doc.addPage({ size: [W, H], margin: 0 });
  await drawBack(doc, member);

  doc.end();
  const pdf = await done;
  keepIdCardCopy(member, pdf); // a copy in Google Drive "ID Cards", in the background
  return pdf;
}

module.exports = { generateIdCard, verifyUrl };
