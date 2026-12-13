import nodemailer from "nodemailer";
import { emailSchema } from "@dairysync/domain";
import { emailConfig, challengeConfig } from "./config";
import {
  changedTemplate,
  resetTemplate,
  verificationTemplate,
  type EmailContent,
} from "./templates";
export class EmailDeliveryError extends Error {
  constructor() {
    super("Email delivery is temporarily unavailable");
  }
}
let transporter: ReturnType<typeof nodemailer.createTransport> | undefined;
let transporterKey = "";
export async function sendEmail(to: string, content: EmailContent) {
  try {
    const config = emailConfig();
    emailSchema.parse(to);
    if (config.provider === "brevo-api") {
      const response = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        signal: AbortSignal.timeout(10000),
        redirect: "error",
        headers: {
          "api-key": config.key,
          "Content-Type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          sender: { name: config.name, email: config.from },
          to: [{ email: to }],
          subject: content.subject,
          htmlContent: content.html,
          textContent: content.text,
          removeTrackingPixel: true,
        }),
      });
      await response.body?.cancel();
      if (!response.ok) throw new EmailDeliveryError();
    } else {
      const smtp = config.smtp!;
      const key = JSON.stringify(smtp);
      if (!transporter || transporterKey !== key) {
        transporter?.close();
        transporter = nodemailer.createTransport({
          host: smtp.host,
          port: smtp.port,
          secure: false,
          requireTLS: true,
          auth: { user: smtp.user, pass: smtp.pass },
          tls: {
            rejectUnauthorized: true,
            minVersion: "TLSv1.2",
            servername: smtp.host,
          },
          connectionTimeout: 5000,
          greetingTimeout: 5000,
          socketTimeout: 10000,
          logger: false,
          debug: false,
          disableFileAccess: true,
          disableUrlAccess: true,
        });
        transporterKey = key;
      }
      const active = transporter;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          active.close();
          reject(new EmailDeliveryError());
        }, 10000);
        timer.unref();
      });
      const result = await Promise.race([
        active.sendMail({
          from: { name: config.name, address: config.from },
          to,
          ...content,
        }),
        timeout,
      ]).finally(() => clearTimeout(timer));
      if (!result.accepted?.length) throw new EmailDeliveryError();
    }
  } catch {
    throw new EmailDeliveryError();
  }
}
// Object methods provide a test seam; production always uses one real selected transport.
export const mailer = {
  sendStatus: (to: string, status: string) => {
    const text =
      "Your DairySync registration status is now " +
      status +
      ". Sign in to review your account.";
    return sendEmail(to, {
      subject: "DairySync account update",
      text,
      html: "<p>" + text + "</p>",
    });
  },
  sendVerificationOTP: (to: string, otp: string) =>
    sendEmail(to, verificationTemplate(otp, challengeConfig().expiry / 60000)),
  sendPasswordResetEmail: (to: string, token: string) => {
    const url = new URL("/reset-password", emailConfig().frontend);
    url.searchParams.set("token", token);
    return sendEmail(
      to,
      resetTemplate(url.toString(), challengeConfig().resetExpiry / 60000),
    );
  },
  sendPasswordChangedEmail: (to: string) => sendEmail(to, changedTemplate()),
};
