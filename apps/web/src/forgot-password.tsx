import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "./store";
import { Field, SubmitForm, val } from "./ui";
import { AuthBrand } from "./verify-email";
export default function ForgotPassword() {
  const [message, setMessage] = useState("");
  return (
    <div className="auth-page">
      <AuthBrand />
      <section className="card">
        <h1>Forgot your password?</h1>
        <p>
          Enter your registered email address to request a password reset link.
        </p>
        <SubmitForm
          onSubmit={async (f) => {
            const result = await api("/auth/forgot-password", null, {
              email: val(f, "email"),
            });
            setMessage(result.message);
          }}
        >
          <Field label="Email">
            <input
              name="email"
              type="email"
              autoComplete="email"
              maxLength={180}
              required
            />
          </Field>
          <button className="save">Send reset link</button>
        </SubmitForm>
        <p role="status">{message}</p>
        <Link to="/login">Back to login</Link>
      </section>
    </div>
  );
}
