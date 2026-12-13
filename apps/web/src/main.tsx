import React, { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useNavigate,
} from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Milk,
  LayoutDashboard,
  Users,
  BookOpen,
  ChartNoAxesCombined,
  Settings as Gear,
  Wallet,
  ClipboardList,
  Menu,
  Cloud,
  LogOut,
} from "lucide-react";
import { liveQuery } from "dexie";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/noto-sans-devanagari/400.css";
import "@fontsource/noto-sans-devanagari/600.css";
import i18n from "./i18n";
import "./style.css";
import {
  api,
  device,
  Store,
  savedIdentity,
  saveIdentity,
  sync,
  pull,
  runCommand,
  type Identity,
  type Work,
  ApiError,
} from "./store";
import { WorkspaceContext, settingsOf } from "./context";
import type { Entry } from "@dairysync/domain";
import { Field, SubmitForm, val } from "./ui";
import ResetPassword from "./reset-password";
import VerifyEmail, { storeVerification } from "./verify-email";
import ForgotPassword from "./forgot-password";
import { AccountGate } from "./account-gate";
const Admin = lazy(() => import("./admin"));
const Collect = lazy(() => import("./collect")),
  Overview = lazy(() => import("./overview")),
  Farmers = lazy(() => import("./farmers")),
  Charges = lazy(() =>
    import("./farmers").then((m) => ({ default: m.Charges })),
  ),
  Rates = lazy(() => import("./rates")),
  Settlements = lazy(() => import("./settlements")),
  Reports = lazy(() => import("./reports")),
  Settings = lazy(() => import("./settings"));
const nav = [
  ["overview", "Overview", LayoutDashboard],
  ["collect", "Milk Collection", Milk],
  ["farmers", "Farmers & Khata", Users],
  ["charges", "Advances & Feed", Wallet],
  ["rates", "Rate Charts", BookOpen],
  ["settlements", "Settlements", ClipboardList],
  ["reports", "Reports", ChartNoAxesCombined],
  ["settings", "Settings", Gear],
] as const;
function Brand() {
  return (
    <Link className="brand" to="/">
      <span className="brand-icon">
        <Milk size={25} />
      </span>
      <span>DairySync</span>
    </Link>
  );
}
function Preferences() {
  const { i18n } = useTranslation(),
    [theme, setTheme] = useState(localStorage.getItem("theme") || "system");
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const update = () => {
      document.documentElement.dataset.theme =
        theme === "system" ? (media.matches ? "dark" : "light") : theme;
    };
    update();
    media.addEventListener("change", update);
    localStorage.setItem("theme", theme);
    return () => media.removeEventListener("change", update);
  }, [theme]);
  return (
    <div className="preferences">
      <select
        aria-label="Language"
        value={i18n.language}
        onChange={(e) => {
          void i18n.changeLanguage(e.target.value);
          localStorage.setItem("language", e.target.value);
          document.documentElement.lang = e.target.value;
        }}
      >
        <option value="en">English</option>
        <option value="mr">मराठी</option>
        <option value="hi">हिन्दी</option>
      </select>
      <select
        aria-label="Theme"
        value={theme}
        onChange={(e) => setTheme(e.target.value)}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </div>
  );
}
function Landing() {
  return (
    <div className="landing">
      <header>
        <Brand />
        <nav>
          <a href="#workflow">How it works</a>
          <a href="#pricing">Pricing</a>
          <Link to="/login">Log in</Link>
          <Link className="button" to="/register">
            Start your dairy
          </Link>
        </nav>
      </header>
      <main>
        <section className="hero">
          <div>
            <p className="eyebrow">BUILT FOR YOUR DAILY MILK COLLECTION</p>
            <h1>
              Milk collection se
              <br />
              <em>farmer payment tak.</em>
              <br />
              Sab ek jagah.
            </h1>
            <p className="lead">
              A simpler day at your dairy. Collect milk, keep every farmer’s
              khata clear, and settle with confidence—even when the internet
              takes a break.
            </p>
            <div className="actions">
              <Link className="button" to="/register">
                Set up your dairy →
              </Link>
              {import.meta.env.DEV && (
                <Link className="button secondary" to="/login?demo=1">
                  Explore synthetic demo
                </Link>
              )}
            </div>
            <p className="language-note">मराठी · हिन्दी · English</p>
          </div>
          <div className="hero-preview">
            <img
              src="/preview.png"
              alt="DairySync collection terminal with farmer lookup, quality readings and delivery value"
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
            />
            <div className="preview-caption">
              <Milk />
              <span>
                One delivery. One clear record.
                <small>Collection → Khata → Settlement</small>
              </span>
            </div>
          </div>
        </section>
        <section id="workflow">
          <p className="eyebrow">FROM THE FIRST CAN TO THE LAST PAYMENT</p>
          <h2>A familiar workflow, with less paperwork.</h2>
          <div className="three-col">
            {[
              [
                "Collect",
                "Find the farmer. Enter litres, Fat and SNF. Save locally through a connection drop.",
              ],
              [
                "Calculate",
                "Use your published Cow or Buffalo rates. Keep the applied chart and receipt together.",
              ],
              [
                "Settle",
                "Review the period, recover advances and feed charges, then record each actual payment.",
              ],
            ].map(([title, body]) => (
              <article className="card" key={title}>
                <h3>{title}</h3>
                <p>{body}</p>
              </article>
            ))}
          </div>
        </section>
        <section className="offline-section">
          <Cloud size={36} />
          <div>
            <h2>Your counter keeps moving.</h2>
            <p>
              Set up online once, then collect offline during your authorized
              session. Entries sync when connectivity returns. Browser storage
              can be cleared, so keep regular backups and renew access before
              the 12-hour session expires.
            </p>
          </div>
        </section>
        <section id="pricing">
          <h2>Simple proposed pricing.</h2>
          <p>
            Pricing is configurable. Subscription checkout is a future
            integration.
          </p>
          <div className="two-col">
            <article className="card">
              <h3>Starter</h3>
              <div className="price">Free</div>
              <p>Core collection, farmer records and statements.</p>
            </article>
            <article className="card">
              <h3>Pro · proposed</h3>
              <div className="price">
                ₹299–₹499 <small>/ month</small>
              </div>
              <p>
                Proposed multi-counter service and managed support. This release
                has no enforced subscription limits.
              </p>
            </article>
          </div>
        </section>
        <section>
          <h2>Questions from the collection desk</h2>
          {[
            [
              "Can I use it offline?",
              "Initial setup requires internet. Provisioned sessions can save collections offline for up to 12 hours. Sync and financial finalization require connectivity.",
            ],
            [
              "Does an export pay the farmer?",
              "Record payments after confirming cash or bank transactions. The exported worksheet is for manual processing.",
            ],
            [
              "Can I print in Marathi or Hindi?",
              "Choose your language and use the print-friendly receipt or Save as PDF in your browser. Essential fonts are bundled for offline use.",
            ],
            [
              "Can I connect my analyzer?",
              "Manual entry is supported. Physical analyzer, scale and thermal-printer adapters require device-specific integration.",
            ],
          ].map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </section>
      </main>
      <footer>
        <Brand />
        <span>Clear records. A calmer collection day.</span>
        <Preferences />
      </footer>
    </div>
  );
}
function Login({
  register = false,
  onIdentity,
}: {
  register?: boolean;
  onIdentity: (i: Identity) => void;
}) {
  const navigate = useNavigate(),
    demo =
      import.meta.env.DEV && new URLSearchParams(location.search).has("demo");
  return (
    <div className="auth-page">
      <Brand />
      <section className="card">
        <h1>{register ? "Set up your dairy" : "Welcome back"}</h1>
        <p>
          {demo
            ? "Synthetic demo · fictional farmers and rates. Use khed@example.test and Synthetic-Dairy-2026! after seeding."
            : "Sign in online to provision this counter."}
        </p>
        <SubmitForm
          onSubmit={async (f) => {
            const body = {
              email: val(f, "email"),
              password: val(f, "password"),
              device: device(),
              ...(register
                ? { name: val(f, "name"), village: val(f, "village") }
                : {}),
              ...(!register && val(f, "dairy")
                ? { dairy: val(f, "dairy") }
                : {}),
            };
            const i = await api(
              "/auth/" + (register ? "register" : "login"),
              null,
              body,
            );
            if (i.code === "EMAIL_VERIFICATION_REQUIRED") {
              sessionStorage.removeItem("identity");
              storeVerification(i);
              navigate("/verify-email");
              return;
            }
            if (i.status !== "approved") {
              saveIdentity(i);
              onIdentity(i);
              navigate("/account/status");
              return;
            }
            const db = new Store(i);
            try {
              await pull(db, i);
            } finally {
              db.close();
            }
            saveIdentity(i);
            onIdentity(i);
            navigate("/app/collect");
          }}
        >
          <Field label="Email">
            <input
              type="email"
              name="email"
              autoComplete="username"
              defaultValue={demo ? "khed@example.test" : ""}
              required
            />
          </Field>
          <Field label="Password">
            <input
              type="password"
              name="password"
              minLength={8}
              maxLength={128}
              autoComplete={register ? "new-password" : "current-password"}
              defaultValue={demo ? "Synthetic-Dairy-2026!" : ""}
              required
            />
          </Field>
          {register ? (
            <>
              <Field label="Dairy name">
                <input name="name" required />
              </Field>
              <Field label="Village">
                <input name="village" required />
              </Field>
            </>
          ) : (
            <details>
              <summary>Choose another dairy membership</summary>
              <Field label="Dairy ID · optional">
                <input name="dairy" />
              </Field>
            </details>
          )}
          <button className="save">
            {register ? "Create dairy" : "Sign in"}
          </button>
        </SubmitForm>
        <p>
          <Link to={register ? "/login" : "/register"}>
            {register
              ? "Already registered? Sign in"
              : "Create a dairy account"}
          </Link>
        </p>
        <small>
          <Link to="/forgot-password">Forgot Password?</Link> Pending local
          entries remain on this device.
        </small>
      </section>
      <Preferences />
    </div>
  );
}
function Workspace({
  identity,
  onIdentity,
}: {
  identity: Identity;
  onIdentity: (i: Identity | null) => void;
}) {
  const { t } = useTranslation(),
    [db] = useState(() => new Store(identity)),
    [rows, setRows] = useState<Entry[]>([]),
    [outbox, setOutbox] = useState<Work[]>([]),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [open, setOpen] = useState(false),
    [online, setOnline] = useState(navigator.onLine),
    [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const refresh = useCallback(async () => {
    setRows(await db.rows.toArray());
    setOutbox(await db.outbox.toArray());
  }, [db]);
  const performSync = useCallback(async () => {
    if (!navigator.onLine) return;
    setBusy(true);
    try {
      await sync(db, identity);
    } catch (e) {
      setMessage((e as Error).message);
      if (
        e instanceof ApiError &&
        (e.status === 401 || e.code === "EMAIL_VERIFICATION_REQUIRED")
      ) {
        sessionStorage.removeItem("identity");
        onIdentity(null);
      }
    } finally {
      setBusy(false);
      await refresh();
    }
  }, [db, identity, onIdentity, refresh]);
  useEffect(() => {
    const sub = liveQuery(() =>
      Promise.all([db.rows.toArray(), db.outbox.toArray()]),
    ).subscribe({
      next: ([r, o]) => {
        setRows(r);
        setOutbox(o);
      },
      error: (e) => setMessage(e.message),
    });
    void performSync();
    const timer = setInterval(() => void performSync(), 15000);
    const change = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) void performSync();
    };
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    return () => {
      sub.unsubscribe();
      clearInterval(timer);
      window.removeEventListener("online", change);
      window.removeEventListener("offline", change);
    };
  }, [db, performSync]);
  useEffect(() => {
    if (import.meta.env.PROD && "serviceWorker" in navigator)
      void navigator.serviceWorker.register("/sw.js").then((reg) => {
        if (reg.waiting) setWaiting(reg.waiting);
        reg.addEventListener("updatefound", () => {
          const worker = reg.installing;
          worker?.addEventListener("statechange", () => {
            if (
              worker.state === "installed" &&
              navigator.serviceWorker.controller
            )
              setWaiting(worker);
          });
        });
      });
  }, []);
  const settings = settingsOf(rows),
    pending = outbox.filter((w) => w.state !== "acknowledged"),
    review = pending.filter((w) => w.state === "needs review");
  async function signOut() {
    if (
      !confirm(
        "Sign out and lock this workspace? Pending entries remain on this device for this account.",
      )
    )
      return;
    try {
      await api("/auth/logout", identity, {});
    } catch {
      setMessage(
        "Online sign-out failed. Close this tab to lock offline access.",
      );
      return;
    }
    sessionStorage.removeItem("identity");
    onIdentity(null);
  }
  const status = review.length
    ? review.length + " entries need review"
    : busy
      ? "Syncing…"
      : !online
        ? "Offline · " + pending.length + " entries saved on this device"
        : pending.length
          ? pending.length + " entries waiting to sync"
          : t("All entries synced");
  return (
    <WorkspaceContext.Provider
      value={{
        db,
        identity,
        rows,
        outbox,
        refresh,
        settings,
        busy,
        notify: setMessage,
        act: async (action) => {
          const r = await runCommand(db, identity, action);
          await refresh();
          return r;
        },
      }}
    >
      <div className="app-shell">
        <aside className={open ? "sidebar open" : "sidebar"}>
          <Brand />
          <div className="dairy-label">
            {settings.name}
            <small>
              {settings.village} · {identity.role}
            </small>
          </div>
          <nav>
            {nav.map(([path, label, Icon]) => (
              <NavLink
                key={path}
                to={"/app/" + path}
                onClick={() => setOpen(false)}
              >
                <Icon size={19} />
                {t(label)}
              </NavLink>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <p>Made for your collection day.</p>
            <button onClick={() => void signOut()}>
              <LogOut size={17} />
              {t("Sign out")}
            </button>
          </div>
        </aside>
        <div className="app-body">
          <header className="topbar">
            <button
              className="menu-button secondary"
              aria-label="Open navigation"
              onClick={() => setOpen(!open)}
            >
              <Menu />
            </button>
            <div className="sync-status">
              <Cloud size={17} />
              <span role="status">{status}</span>
              <button
                className="text-button"
                onClick={() => void performSync()}
                disabled={busy || !online}
              >
                Sync
              </button>
            </div>
            <Preferences />
          </header>
          <main>
            {identity.demo && (
              <div className="demo-banner">
                Synthetic demo · example identities and rates
              </div>
            )}
            {message && (
              <div className="notice" role="status">
                <span>{message}</span>
                <button
                  className="text-button"
                  onClick={() => setMessage("")}
                  aria-label="Dismiss message"
                >
                  ×
                </button>
              </div>
            )}
            {Date.parse(identity.expires) <= Date.now() && (
              <p className="error">
                Offline authorization expired.{" "}
                <Link to="/login">Sign in again</Link>. Pending work is
                preserved.
              </p>
            )}
            {waiting && (
              <div className="notice">
                An update is ready.
                <button
                  onClick={() => {
                    if (
                      confirm(
                        "Finish the current entry before updating. Saved data will remain.",
                      )
                    ) {
                      waiting.postMessage("ACTIVATE");
                      navigator.serviceWorker.addEventListener(
                        "controllerchange",
                        () => location.reload(),
                        { once: true },
                      );
                    }
                  }}
                >
                  Update and reload
                </button>
              </div>
            )}
            <Suspense fallback={<p>Loading workspace…</p>}>
              <Routes>
                <Route path="overview" element={<Overview />} />
                <Route path="collect" element={<Collect />} />
                <Route path="farmers" element={<Farmers />} />
                <Route
                  path="charges"
                  element={
                    identity.role === "operator" ? (
                      <p>Accountant or owner access required.</p>
                    ) : (
                      <Charges />
                    )
                  }
                />
                <Route path="rates" element={<Rates />} />
                <Route
                  path="settlements"
                  element={
                    identity.role === "operator" ? (
                      <p>Accountant or owner access required.</p>
                    ) : (
                      <Settlements />
                    )
                  }
                />
                <Route path="reports" element={<Reports />} />
                <Route path="settings" element={<Settings />} />
                <Route path="*" element={<Navigate to="collect" />} />
              </Routes>
            </Suspense>
          </main>
        </div>
        <nav className="bottom-nav">
          <NavLink to="/app/collect">
            <Milk size={20} />
            Collect
          </NavLink>
          <NavLink to="/app/farmers">
            <Users size={20} />
            Farmers
          </NavLink>
          <NavLink to="/app/charges">
            <BookOpen size={20} />
            Khata
          </NavLink>
          <button onClick={() => setOpen(!open)}>
            <Menu size={20} />
            More
          </button>
        </nav>
      </div>
    </WorkspaceContext.Provider>
  );
}
function App() {
  const [identity, setIdentity] = useState(savedIdentity);
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route
          path="/admin/*"
          element={
            <Suspense fallback={<p>Loading…</p>}>
              <Admin brand={<Brand />} preferences={<Preferences />} />
            </Suspense>
          }
        />
        <Route
          path="/account/status"
          element={
            identity ? (
              <AccountGate
                identity={identity}
                update={setIdentity}
                brand={<Brand />}
                preferences={<Preferences />}
              />
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />
        <Route path="/login" element={<Login onIdentity={setIdentity} />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route
          path="/verify-email"
          element={
            <VerifyEmail
              onIdentity={async (i) => {
                if (i.status !== "approved") {
                  saveIdentity(i);
                  setIdentity(i);
                  location.assign("/account/status");
                  return;
                }
                const db = new Store(i);
                try {
                  await pull(db, i);
                } finally {
                  db.close();
                }
                saveIdentity(i);
                setIdentity(i);
                location.assign("/app/collect");
              }}
            />
          }
        />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route
          path="/register"
          element={<Login register onIdentity={setIdentity} />}
        />
        <Route
          path="/app/*"
          element={
            identity ? (
              <AccountGate
                key={identity.user + identity.dairy + identity.expires}
                identity={identity}
                update={setIdentity}
                brand={<Brand />}
                preferences={<Preferences />}
              >
                <Workspace identity={identity} onIdentity={setIdentity} />
              </AccountGate>
            ) : (
              <Navigate to="/login" />
            )
          }
        />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </BrowserRouter>
  );
}
void i18n;
createRoot(document.getElementById("root")!).render(<App />);
