const digilocker = require("../digilocker/service");
const { parseDateOnly } = require("../shared/dates");
const { checkFileContents, saveUploads, toStoredFile, removeStoredFiles } = require("../documents/upload");

// Re-KYC through DigiLocker: puts the details Aadhaar has now on the member's record, like the
// join form does. Whatever Aadhaar does not have (or DigiLocker did not send) stays as it was.
//
// Life: name, date of birth, gender, father's / husband's name, address, mobile and photograph.
// Institutional: the Aadhaar is the authorized contact person's, so only their name is updated,
// never the institution's own name, address or phone number.
//
// Returns the details that were replaced, kept with the re-KYC in member.kycChecks. The member
// is not saved here. Throws (503) when the new photograph could not be stored.
async function applyRekyc(member, verification) {
  const fresh = {};
  digilocker.applyVerified(fresh, verification);
  const previous = {};
  const replace = (key, value) => {
    if (!value) return;
    previous[key] = member[key];
    member[key] = value;
  };

  if (member.membershipType === "INSTITUTIONAL") {
    replace("contactPerson", fresh.name);
    return previous;
  }

  // The photograph first: if it cannot be stored, nothing else has been changed.
  const photo = await digilocker.photoFile(verification);
  if (photo) {
    const files = { photo };
    const errors = await checkFileContents(files);
    if (Object.keys(errors).length) {
      console.warn(`[REKYC] ${member.membershipId}: Aadhaar photo not used:`, Object.values(errors).join(" "));
    } else {
      await saveUploads(files, { label: `${member.membershipId} ${fresh.name || member.name}` });
      const old = member.documents && member.documents.photo;
      if (old && old.filename) {
        previous.photo = old.toObject ? old.toObject() : old;
        await removeStoredFiles([old.filename]); // keeps it: stored files are never deleted
      }
      member.set("documents.photo", toStoredFile(photo));
    }
  }

  replace("name", fresh.name);
  replace("dob", parseDateOnly(fresh.dob));
  replace("gender", fresh.gender);
  replace("fatherName", fresh.fatherName);
  replace("whatsapp", fresh.whatsapp);

  // The address changes as a whole, so parts of an old and a new address are never mixed.
  const { line1, line2 = "", city, state, pincode } = fresh.address;
  if (line1 && city && state && pincode) {
    previous.address = member.address && member.address.toObject ? member.address.toObject() : member.address;
    member.address = { line1, line2, city, state, pincode };
  } else {
    console.warn(`[REKYC] ${member.membershipId}: the Aadhaar address is incomplete, the old address was kept.`);
  }

  member.aadhaar = {
    verified: true,
    verifiedAt: verification.verifiedAt,
    last4: verification.aadhaar.last4 || (member.aadhaar && member.aadhaar.last4) || "",
    verificationId: verification.verificationId,
    provider: verification.provider,
  };
  return previous;
}

module.exports = { applyRekyc };
