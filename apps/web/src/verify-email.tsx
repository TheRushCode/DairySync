import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { type VerificationRequired } from "@dairysync/domain";
import { api, ApiError, type Identity } from "./store";
import { SubmitForm } from "./ui";
export function AuthBrand() {
  return (
    <Link className="brand" to="/">
      DairySync
    </Link>
  );
}
export function storeVerification(value: VerificationRequired) {
  sessionStorage.setItem("email-verification", JSON.stringify(value));
}
function savedVerification(): VerificationRequired | null {
  try {
    const v = JSON.parse(
      sessionStorage.getItem("email-verification") || "null",
    );
    return v?.code === "EMAIL_VERIFICATION_REQUIRED" &&
      /^[a-f0-9]{64}$/.test(v.verificationChallenge)
      ? v
      : null;
  } catch {
    return null;
  }
}
export default function VerifyEmail({
  onIdentity,
}: {
  onIdentity: (i: Identity) => Promise<void>;
}) {
  const [pending, setPending] = useState(savedVerification),
    [digits, setDigits] = useState(Array<string>(6).fill("")),
    [now, setNow] = useState(Date.now()),
    [sending, setSending] = useState(false),
    [message, setMessage] = useState("");
  const fields = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const expired = !pending || Date.parse(pending.challengeExpiresAt) <= now;
  const wait = pending
    ? Math.max(0, Math.ceil((Date.parse(pending.resendAt) - now) / 1000))
    : 0;
  return (
    <div className="auth-page">
      <AuthBrand />
      <section className="card">
        <h1>Verify your email address</h1>
        {expired ? (
          <p>
            Your verification session expired.{" "}
            <Link to="/login">Sign in again</Link> to request a new session.
          </p>
        ) : (
          <>
            <p>
              Enter the six-digit code sent to {pending.maskedEmail}. Codes
              expire after five minutes.
            </p>
            {pending.delivery === "failed" && (
              <p role="alert">
                Email delivery is temporarily unavailable. Your account is
                saved. Try resending when the countdown ends.
              </p>
            )}
            <SubmitForm
              onSubmit={async () => {
                try {
                  const result = await api("/auth/verify-email", null, {
                    verificationChallenge: pending.verificationChallenge,
                    otp: digits.join(""),
                  });
                  sessionStorage.removeItem("email-verification");
                  setMessage("Email verified. Checking your account…");
                  await onIdentity(result);
                } catch (e) {
                  if (
                    e instanceof ApiError &&
                    e.code === "INVALID_VERIFICATION_CHALLENGE"
                  ) {
                    sessionStorage.removeItem("email-verification");
                    setPending(null);
                  }
                  throw e;
                }
              }}
            >
              <div
                className="otp-inputs"
                role="group"
                aria-label="Six-digit verification code"
              >
                {digits.map((digit, index) => (
                  <input
                    key={index}
                    ref={(el) => {
                      fields.current[index] = el;
                    }}
                    aria-label={`Digit ${index + 1}`}
                    autoFocus={index === 0}
                    value={digit}
                    type="text"
                    inputMode="numeric"
                    autoComplete={index === 0 ? "one-time-code" : "off"}
                    pattern="[0-9]"
                    maxLength={1}
                    required
                    onChange={(e) => {
                      const value = e.target.value.replace(/\D/g, "").slice(-1);
                      setDigits((d) =>
                        d.map((v, i) => (i === index ? value : v)),
                      );
                      if (value) fields.current[index + 1]?.focus();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Backspace" && !digit)
                        fields.current[index - 1]?.focus();
                    }}
                    onPaste={(e) => {
                      const value = e.clipboardData.getData("text").trim();
                      if (/^\d{6}$/.test(value)) {
                        e.preventDefault();
                        setDigits(value.split(""));
                        fields.current[5]?.focus();
                      }
                    }}
                  />
                ))}
              </div>
              <button className="save">Verify Email</button>
            </SubmitForm>
            <button
              className="secondary"
              disabled={sending || wait > 0}
              onClick={async () => {
                if (sending) return;
                setSending(true);
                setMessage("");
                try {
                  const value = await api("/auth/resend-otp", null, {
                    verificationChallenge: pending.verificationChallenge,
                  });
                  storeVerification(value);
                  setPending(value);
                  setDigits(Array(6).fill(""));
                  setMessage(
                    value.delivery === "failed"
                      ? "Email could not be sent. Try again later."
                      : "A new code was sent.",
                  );
                  fields.current[0]?.focus();
                } catch (e) {
                  setMessage(
                    e instanceof Error ? e.message : "Unable to resend",
                  );
                  if (e instanceof ApiError && e.retryAfter) {
                    const value = {
                      ...pending,
                      resendAt: new Date(
                        Date.now() + e.retryAfter * 1000,
                      ).toISOString(),
                    };
                    storeVerification(value);
                    setPending(value);
                  }
                } finally {
                  setSending(false);
                }
              }}
            >
              {sending
                ? "Sending…"
                : wait > 0
                  ? `Resend code in ${wait}s`
                  : "Resend OTP"}
            </button>
            <p role="status">{message}</p>
          </>
        )}
        <p>
          <Link
            to="/login"
            onClick={() => sessionStorage.removeItem("email-verification")}
          >
            Back to login
          </Link>{" "}
          ·{" "}
          <Link
            to="/register"
            onClick={() => sessionStorage.removeItem("email-verification")}
          >
            Restart registration with another email
          </Link>
        </p>
        <small>
          Restarting creates a separate pending account. Contact your
          administrator to correct an existing account’s email after identity
          verification.
        </small>
      </section>
    </div>
  );
}
