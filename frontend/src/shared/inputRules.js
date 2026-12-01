// Characters each kind of field accepts while typing; anything else is dropped as it is typed
// or pasted. The server checks the same rules (backend/members/validateMember.js).

// Person names and places: letters (any script), spaces and . ' - only — no numbers.
export const personName = (v) => v.replace(/[^\p{L}\p{M} .'-]/gu, "");

// Institution, department, designation: letters, digits and . , & ' ( ) / : + -
export const orgText = (v) => v.replace(/[^\p{L}\p{M}\d .,&'()/:+-]/gu, "");

// Numbers only, at most `max` digits (mobile, PIN code, amounts).
export const digitsOnly = (v, max) => {
  const d = v.replace(/\D/g, "");
  return max ? d.slice(0, max) : d;
};
