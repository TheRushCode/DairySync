import { useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "./store";
import { Field, SubmitForm, val } from "./ui";
import { AuthBrand } from "./verify-email";
// Capture once, remove before React renders or a user follows another link. Never persist token.
const queryToken = new URLSearchParams(location.search).get("token") || "";
if (new URLSearchParams(location.search).has("token")) {
  const url = new URL(location.href);
  url.searchParams.delete("token");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
}
export default function ResetPassword() {
  const [done, setDone] = useState(false),
    [token] = useState(queryToken),
    [invalid, setInvalid] = useState(
      !!queryToken && !/^[a-f0-9]{64}$/.test(queryToken),
    ),
    [visible, setVisible] = useState(false),
    [password, setPassword] = useState("");
  const strength =
    password.length >= 16
      ? "Strong length"
      : password.length >= 12
        ? "Meets minimum length"
        : "Use at least 12 characters";
  return (
    <div className="auth-page">
      <AuthBrand />
      <section className="card">
        <h1>Reset your password</h1>
        {done ? (
          <p role="status">
            Password changed. All sessions have been signed out.{" "}
            <Link to="/login">Sign in again</Link>. You will still need to
            verify your email if it is unverified.
          </p>
        ) : invalid ? (
          <p role="alert">
            This reset link is invalid or expired.{" "}
            <Link to="/forgot-password">Request a new link</Link>.
          </p>
        ) : (
          <>
            <p>
              Choose a unique password with 12–128 characters. A longer
              passphrase is recommended.
            </p>
            <SubmitForm
              onSubmit={async (f) => {
                if (val(f, "password") !== val(f, "confirm"))
                  throw new Error("Passwords do not match");
                try {
                  await api("/auth/reset-password", null, {
                    token: token || val(f, "token"),
                    newPassword: val(f, "password"),
                    confirmPassword: val(f, "confirm"),
                  });
                  sessionStorage.removeItem("identity");
                  setDone(true);
                } catch (e) {
                  if (
                    e instanceof ApiError &&
                    ["INVALID_RESET_TOKEN", "RESET_TOKEN_EXPIRED"].includes(
                      e.code || "",
                    )
                  )
                    setInvalid(true);
                  throw e;
                }
              }}
            >
              {!token && (
                <Field label="Recovery token">
                  <input
                    name="token"
                    type="password"
                    autoComplete="off"
                    minLength={64}
                    maxLength={64}
                    pattern="[a-f0-9]{64}"
                    required
                  />
                </Field>
              )}
              <Field label="New password">
                <input
                  name="password"
                  type={visible ? "text" : "password"}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={12}
                  maxLength={128}
                  aria-describedby="password-strength"
                  required
                />
              </Field>
              <p id="password-strength" role="status">
                {strength}
              </p>
              <Field label="Confirm password">
                <input
                  name="confirm"
                  type={visible ? "text" : "password"}
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  required
                />
              </Field>
              <button
                type="button"
                className="secondary"
                onClick={() => setVisible((v) => !v)}
                aria-pressed={visible}
              >
                {visible ? "Hide passwords" : "Show passwords"}
              </button>
              <button className="save">Reset password</button>
            </SubmitForm>
          </>
        )}
        <p>
          <Link to="/login">Back to login</Link>
        </p>
      </section>
    </div>
  );
}
