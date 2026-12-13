import { z } from "zod";
import { emailSchema } from "@dairysync/domain";
const integer = (name: string, fallback: number, min: number, max: number) =>
  z.coerce
    .number()
    .int()
    .min(min)
    .max(max)
    .parse(process.env[name] || fallback);
export function emailConfig() {
  const provider = z
    .enum(["brevo-api", "brevo-smtp"])
    .parse(process.env.EMAIL_PROVIDER || "brevo-api");
  const from = emailSchema.parse(process.env.EMAIL_FROM_ADDRESS);
  const name = z
    .string()
    .min(1)
    .max(100)
    .regex(/^[^\r\n]+$/)
    .parse(process.env.EMAIL_FROM_NAME || "DairySync");
  const url = new URL(process.env.FRONTEND_URL || "");
  if (
    url.origin !== process.env.FRONTEND_URL ||
    url.username ||
    url.password ||
    (url.protocol !== "https:" &&
      !(
        process.env.NODE_ENV !== "production" &&
        ["localhost", "127.0.0.1"].includes(url.hostname) &&
        url.protocol === "http:"
      ))
  )
    throw new Error("Configure trusted FRONTEND_URL origin");
  if (
    process.env.NODE_ENV === "production" &&
    url.origin !== process.env.APP_ORIGIN
  )
    throw new Error("FRONTEND_URL must match APP_ORIGIN");
  const key =
    provider === "brevo-api"
      ? z.string().min(16).parse(process.env.BREVO_API_KEY)
      : "";
  const smtp =
    provider === "brevo-smtp"
      ? {
          host: z
            .literal("smtp-relay.brevo.com")
            .parse(process.env.BREVO_SMTP_HOST || "smtp-relay.brevo.com"),
          port: z.coerce
            .number()
            .pipe(z.literal(587))
            .parse(process.env.BREVO_SMTP_PORT || 587),
          user: z.string().min(1).parse(process.env.BREVO_SMTP_USER),
          pass: z
            .string()
            .min(1)
            .refine(
              (v) =>
                !v.startsWith("xkeysib-") && v !== process.env.BREVO_API_KEY,
            )
            .parse(process.env.BREVO_SMTP_KEY),
        }
      : undefined;
  return { provider, from, name, frontend: url.origin, key, smtp };
}
export function challengeConfig() {
  const secret = z
    .string()
    .length(64)
    .regex(/^[a-f0-9]+$/i)
    .parse(process.env.EMAIL_OTP_SECRET);
  return {
    secret,
    expiry: integer("EMAIL_OTP_EXPIRY_MINUTES", 5, 1, 10) * 60000,
    cooldown: integer("EMAIL_OTP_RESEND_COOLDOWN_SECONDS", 60, 60, 3600) * 1000,
    attempts: integer("EMAIL_OTP_MAX_ATTEMPTS", 5, 1, 5),
    hourly: integer("EMAIL_OTP_MAX_RESENDS_PER_HOUR", 5, 1, 5),
    resetExpiry: integer("PASSWORD_RESET_EXPIRY_MINUTES", 15, 1, 30) * 60000,
  };
}
export function validateEmailEnvironment() {
  emailConfig();
  challengeConfig();
}
