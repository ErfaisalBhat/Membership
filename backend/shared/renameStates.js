// State names changed on the forms (Delhi -> NCT of Delhi, Kerala -> Keralam). Records saved
// with the old names are renamed when the server starts, so the State dropdown still shows them
// when the admin edits a member, and ID cards and exports use the new names. Runs on every start;
// once renamed there is nothing left to change.

const RENAMED = {
  Delhi: "NCT of Delhi",
  Kerala: "Keralam",
};

const PATHS = {
  Member: ["address.state", "affiliation.state"],
  Application: ["address.state", "affiliation.state"],
  DigilockerVerification: ["aadhaar.address.state"],
};

async function renameStates() {
  const models = {
    Member: require("../members/Member"),
    Application: require("../join/Application"),
    DigilockerVerification: require("../digilocker/DigilockerVerification"),
  };
  let changed = 0;
  for (const [name, paths] of Object.entries(PATHS)) {
    const Model = models[name];
    for (const path of paths) {
      for (const [from, to] of Object.entries(RENAMED)) {
        // updateMany on the raw collection: no schema validation or timestamps for a rename.
        const r = await Model.collection.updateMany({ [path]: from }, { $set: { [path]: to } });
        changed += r.modifiedCount || 0;
      }
    }
  }
  if (changed) console.log(`State names updated on ${changed} record field(s) (Delhi -> NCT of Delhi, Kerala -> Keralam).`);
}

module.exports = { renameStates, RENAMED };
