export type EmailContent = { subject: string; html: string; text: string };
const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
function template(
  subject: string,
  lines: string[],
  action?: { url: string; label: string },
): EmailContent {
  const text = [
    "Hello,",
    ...lines,
    ...(action ? [action.label + ": " + action.url] : []),
    "Regards,",
    "DairySync Team",
  ].join("\n\n");
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f5f8f6;font-family:Arial,sans-serif;color:#16332b"><table role="presentation" style="width:100%;padding:24px"><tr><td><table role="presentation" style="width:100%;max-width:560px;margin:auto;background:white;border-radius:16px;padding:28px"><tr><td><h1 style="color:#19745a;font-size:24px">DairySync</h1><h2 style="font-size:20px">${escape(subject)}</h2><p>Hello,</p>${lines.map((l) => `<p style="line-height:1.6;overflow-wrap:anywhere">${escape(l)}</p>`).join("")}${action ? `<p><a rel="noreferrer" style="display:inline-block;padding:14px 20px;background:#19745a;color:white;border-radius:8px;text-decoration:none" href="${escape(action.url)}">${escape(action.label)}</a></p><p style="overflow-wrap:anywhere">${escape(action.url)}</p>` : ""}<p>Regards,<br>DairySync Team</p></td></tr></table></td></tr></table></body></html>`;
  return { subject, html, text };
}
export const verificationTemplate = (otp: string, minutes: number) =>
  template("Verify your DairySync email address", [
    "Thank you for using DairySync.",
    "Your email verification code is: " + otp,
    `This code is valid for ${minutes} minutes.`,
    "For your security, do not share this code with anyone.",
    "If you did not request this verification, you can safely ignore this email.",
  ]);
export const resetTemplate = (url: string, minutes: number) =>
  template(
    "Reset your DairySync password",
    [
      "We received a request to reset your DairySync account password.",
      `This link expires in ${minutes} minutes and can only be used once.`,
      "If you did not request a password reset, you can safely ignore this email.",
    ],
    { url, label: "Reset Password" },
  );
export const changedTemplate = () =>
  template("Your DairySync password has been changed", [
    "Your DairySync account password has been successfully changed.",
    "If you did not make this change, please contact your DairySync deployment administrator immediately.",
  ]);
