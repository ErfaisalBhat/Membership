// Is the name on the Aadhaar the name in the Society's old records? Used for the first re-KYC of
// an imported Life member, who has no earlier Aadhaar here to compare with.
//
// Old lists and Aadhaar rarely agree letter for letter, so these count as the same person:
//   "Dr. F. M. Bhat" / "Faisal Mushtaq Bhat"    titles left out, initials
//   "Anil Kumar" / "Anil Kumar Sharma"          a part missing on one side
//   "Choudhary" / "Chaudhary"                   one letter different (words of 5 letters or more)
//   "Mohd. Aslam" / "Mohammad Aslam", "Ram Kumar" / "Ramkumar"

const { TITLES: LIST_TITLES } = require("../shared/nameCase");

const TITLES = new Set([...LIST_TITLES, "sri", "late"]);
const MOHAMMAD = new Set(["md", "mohd", "mohammed", "mohamed", "mohamad", "muhammad", "muhammed", "mohammad"]);

function words(name) {
  const all = String(name || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((w) => (MOHAMMAD.has(w) ? "mohammad" : w));
  const rest = all.filter((w) => !TITLES.has(w));
  return rest.length ? rest : all;
}

// At most one letter added, dropped or changed.
function oneLetterApart(a, b) {
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const restA = a.slice(i);
  const restB = b.slice(i);
  return restA.slice(1) === restB.slice(1) || restA.slice(1) === restB || restA === restB.slice(1);
}

const isInitialOf = (a, b) => (a.length === 1 || b.length === 1) && a[0] === b[0];

// How many words of the shorter name are found in the longer one (each used once), and how
// many of those are whole words, not just initials.
function compare(a, b) {
  const [short, long] = a.length <= b.length ? [[...a], [...b]] : [[...b], [...a]];
  const total = short.length;
  let whole = 0;
  let initials = 0;
  const take = (test) => {
    let n = 0;
    for (let i = short.length - 1; i >= 0; i--) {
      const at = long.findIndex((w) => test(short[i], w));
      if (at === -1) continue;
      short.splice(i, 1);
      long.splice(at, 1);
      n++;
    }
    return n;
  };
  whole += take((x, y) => x === y && x.length > 1);
  whole += take(oneLetterApart);
  initials += take(isInitialOf);
  return { all: total > 0 && whole + initials === total, whole };
}

function sameName(a, b) {
  const x = words(a);
  const y = words(b);
  if (!x.length || !y.length) return false;
  if (x.join("") === y.join("")) return true;
  const { all, whole } = compare(x, y);
  return all && whole > 0;
}

// The name matches, or part of it does and the date of birth is the same (e.g. a surname changed
// after marriage). Dates as "YYYY-MM-DD", "" when not known.
function samePerson(record, aadhaar) {
  if (sameName(record.name, aadhaar.name)) return true;
  return !!record.dob && record.dob === aadhaar.dob && compare(words(record.name), words(aadhaar.name)).whole > 0;
}

module.exports = { sameName, samePerson };
