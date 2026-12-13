import { useEffect, useState, type ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { ClipboardList } from "lucide-react";
import { api, ApiError, saveIdentity, type Identity } from "./store";
type Info = {
  status: string;
  name: string;
  village: string;
  email?: string;
  registeredAt?: string;
  changedAt?: string;
  reason?: string;
  expires: string;
};
export function AccountGate({
  identity,
  update,
  brand,
  preferences,
  children,
}: {
  identity: Identity;
  update: (i: Identity | null) => void;
  brand: ReactNode;
  preferences: ReactNode;
  children?: ReactNode;
}) {
  const [info, setInfo] = useState<Info>();
  const [error, setError] = useState("");
  const [checked, setChecked] = useState(
    !navigator.onLine && identity.status === "approved",
  );
  const [attempt, retry] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    function logout() {
      sessionStorage.removeItem("identity");
      update(null);
    }
    const remaining = Date.parse(identity.expires) - Date.now();
    if (!(remaining > 0)) {
      logout();
      return;
    }
    const timer = setTimeout(logout, remaining);
    let active = true;
    const blocked = (event: Event) => {
      if ((event as CustomEvent<Identity>).detail.dairy !== identity.dairy)
        return;
      active = false;
      const updated = { ...identity, status: "blocked" };
      saveIdentity(updated);
      setChecked(false);
      update(updated);
    };
    const reconnect = () => {
      setChecked(false);
      retry((x) => x + 1);
    };
    window.addEventListener("dairy-blocked", blocked);
    window.addEventListener("online", reconnect);
    if (navigator.onLine) {
      setBusy(true);
      setError("");
      api("/account/status", identity)
        .then((result: Info) => {
          if (!active) return;
          setInfo(result);
          if (
            identity.status !== result.status ||
            identity.expires !== result.expires
          ) {
            const updated = {
              ...identity,
              status: result.status,
              expires: result.expires,
            };
            saveIdentity(updated);
            update(updated);
          }
          setChecked(true);
        })
        .catch((e) => {
          if (!active) return;
          if (e instanceof ApiError && [401, 403].includes(e.status)) logout();
          else
            setError(
              "Status unavailable. Reconnect and try again. Local entries are preserved.",
            );
        })
        .finally(() => {
          if (active) setBusy(false);
        });
    } else if (identity.status !== "approved")
      setError("Connect to check your account status.");
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("dairy-blocked", blocked);
      window.removeEventListener("online", reconnect);
    };
  }, [identity, attempt, update]);
  if (!(Date.parse(identity.expires) > Date.now()))
    return <Navigate to="/login" replace />;
  if (checked && identity.status === "approved")
    return children ?? <Navigate to="/app/collect" replace />;
  if (info && info.status !== "approved" && children)
    return <Navigate to="/account/status" replace />;
  return (
    <div className="auth-page">
      {brand}
      <section className="card">
        {info && info.status !== "approved" && (
          <>
            <ClipboardList aria-hidden="true" />
            <h1>
              {info.status === "pending"
                ? "Registration under review"
                : info.status === "rejected"
                  ? "Registration not approved"
                  : info.status === "suspended"
                    ? "Your dairy account is suspended"
                    : "Account needs review"}
            </h1>
            <p>
              {info.status === "pending"
                ? "Your registration request has been submitted successfully. You will be able to access DairySync once your dairy account has been approved by the administrator."
                : "Contact the platform administrator for assistance. Local entries are preserved."}
            </p>
            <p>{info.reason}</p>
            {info.status !== "pending" && info.changedAt && (
              <p>Decision date {new Date(info.changedAt).toLocaleString()}</p>
            )}
            <strong>
              {info.name} · {info.village}
            </strong>
            <p>{info.email}</p>
            <p>
              {info.status} ·{" "}
              {info.registeredAt &&
                new Date(info.registeredAt).toLocaleString()}
            </p>
            <small>Reference {identity.dairy}</small>
          </>
        )}
        <p role="status">{busy ? "Checking account status…" : error}</p>
        <button disabled={busy} onClick={() => retry((x) => x + 1)}>
          Refresh status
        </button>
        <button
          onClick={() =>
            void api("/auth/logout", identity, {})
              .then(() => {
                sessionStorage.removeItem("identity");
                update(null);
              })
              .catch(() => setError("Reconnect to sign out."))
          }
        >
          Sign out
        </button>
      </section>
      {preferences}
    </div>
  );
}
