import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "./store";
import { Field, SubmitForm, val } from "./ui";

export default function ResetPassword() {
  const [done, setDone] = useState(false);
  return (
    <div className="auth-page">
      <section className="card">
        <h1>Reset your password</h1>
        {done ? (
          <p>
            Password changed. All sessions have been signed out.{" "}
            <Link to="/login">Sign in again</Link>.
          </p>
        ) : (
          <>
            <p>
              Ask your deployment administrator for a recovery token after
              verifying your identity. Tokens expire after 15 minutes.
            </p>
            <SubmitForm
              onSubmit={async (f) => {
                if (val(f, "password") !== val(f, "confirm"))
                  throw new Error("Passwords do not match");
                await api("/auth/reset-password", null, {
                  token: val(f, "token"),
                  password: val(f, "password"),
                });
                sessionStorage.removeItem("identity");
                setDone(true);
              }}
            >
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
              <Field label="New password">
                <input
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  required
                />
              </Field>
              <Field label="Confirm password">
                <input
                  name="confirm"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  required
                />
              </Field>
              <button className="save">Reset password</button>
            </SubmitForm>
          </>
        )}
      </section>
    </div>
  );
}
