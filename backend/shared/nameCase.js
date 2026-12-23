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

module.exports = { personNameCase };
