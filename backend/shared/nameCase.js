// Names are shown and saved with a capital at the start of each word, whatever was typed or
// came from Aadhaar:
// "faisal mushtaq bhat" / "FAISAL MUSHTAQ BHAT" -> "Faisal Mushtaq Bhat",
// "a.k. sharma" -> "A.K. Sharma", "d'souza" -> "D'Souza", "ram-kumar" -> "Ram-Kumar".
// Extra spaces are dropped. Letters of other scripts (Hindi …) are left as they are.
function personNameCase(v) {
  return String(v == null ? "" : v)
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/(^|[\s.'’-])(\p{Ll})/gu, (m, sep, ch) => sep + ch.toUpperCase());
}

// Titles written with a name in lists. Not "Md" (Mohammad), nor "Sri" and "Kumari", which are
// also given names (Sri Devi).
const TITLES = [
  "dr", "prof", "professor", "asst", "assistant", "assoc", "associate", "er", "engr", "adv", "advocate",
  "mr", "mrs", "ms", "miss", "mx", "shri", "smt", "sh", "km", "pt", "capt", "col", "maj", "lt", "gen", "brig",
];
const ANY_TITLE = `(?:${TITLES.join("|")})`;
const TITLE_FIRST = new RegExp(`^[\\s(.]*${ANY_TITLE}(?:[\\s.)/&-]+|$)`, "i"); // "Dr. …", "(Dr.) …", "Mr.Ravi"
const TITLE_LAST = new RegExp(`\\s*\\(\\s*${ANY_TITLE}\\.?\\s*\\)\\s*$|\\s+${ANY_TITLE}\\.\\s*$|[\\s(]+ph\\.?\\s*d\\.?\\s*\\)?\\s*$`, "i"); // "… (Dr.)", "… Ph.D."

// "Prof. (Dr.) S. Rao" -> "S. Rao", "Bhat, Dr. Faisal" -> "Bhat, Faisal", "Ravi Gupta (Er.)" -> "Ravi Gupta".
// Initials with dots are not titles: "E.R. Rao" and "M.S. Gill" stay.
function withoutTitles(v) {
  return String(v == null ? "" : v)
    .split(",")
    .map((part) => {
      let s = part.trim();
      for (let before = ""; s !== before; ) {
        before = s;
        s = s.replace(TITLE_FIRST, "").replace(TITLE_LAST, "").trim();
      }
      return /^ph\.?\s*d\.?$/i.test(s) ? "" : s;
    })
    .filter(Boolean)
    .join(", ");
}

module.exports = { personNameCase, withoutTitles, TITLES };
