// "Reset" of a rejected application (application page and the Members page's Rejected tab):
// the applicant is emailed to fill the form again; a payment they made is kept for it.

export const RESET_QUESTION = (name) =>
  `Reset ${name}'s application?\n\n` +
  "The rejection is withdrawn and the applicant is emailed a link to fill the application form again. " +
  "If they have paid, the payment is kept and linked to the new application, so they do not pay again.";

// The message after a reset (res: the server's answer, with paid and email).
export function resetDoneMessage(name, res) {
  const emailed = res.email?.sent ? " An email has been sent asking them to fill the form again." : " The email could not be sent; please contact the applicant.";
  return `${name}'s application was reset.${emailed}${res.paid ? " Their payment is kept for the new application." : ""}`;
}
