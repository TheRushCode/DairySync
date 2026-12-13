import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { api, ApiError } from "./store";
import { Card, Field, SubmitForm, val } from "./ui";
import "./admin.css";
import {AdminCredentials} from "./admin-credentials";
type Dairy = {
  _id: string;
  settings: { name: string; village: string };
  ownerEmail?: string;
  registeredAt?: string;
  changedAt: string;
  status: string;
  reason?: string;
};
type Event = {
  _id: string;
  action: string;
  admin?: string;
  dairy?: string;
  at: string;
  previous?: string;
  status?: string;
  reason?: string;
};
type Stats = {
  counts: Record<string, number>;
  received: number;
  email: string;
  expires: string;
  recent: Dairy[];
  approved: Dairy[];
  events: Event[];
};
type Page<T> = { items: T[]; total: number; size: number };
const actions: Record<string, string[]> = {
  pending: ["approve", "reject"],
  approved: ["suspend"],
  suspended: ["reactivate"],
};
const statuses = ["pending", "approved", "rejected", "suspended"];
const date = (s?: string) => (s ? new Date(s).toLocaleString() : "Unknown");
function Activity({ items }: { items: Event[] }) {
  return (
    <>
      {!items.length && <p>No activity found.</p>}
      {items.map((e) => (
        <article key={e._id}>
          <strong>{e.action.replaceAll("_", " ")}</strong> · {date(e.at)}
          <p>
            {e.previous && e.previous + " → "}
            {e.status} {e.reason}
          </p>
          {e.dairy && <Link to={"/admin/dairies/" + e.dairy}>{e.dairy}</Link>}
          {e.admin && <small> Administrator {e.admin}</small>}
        </article>
      ))}
    </>
  );
}
function Listings({
  items,
  decide,
}: {
  items: Dairy[];
  decide?: (item: Dairy, action: string) => void;
}) {
  return (
    <>
      {!items.length && <p>No matching dairies.</p>}
      {items.map((d) => (
        <article key={d._id}>
          <h3>
            <Link to={"/admin/dairies/" + d._id}>{d.settings.name}</Link> ·{" "}
            {d.status ?? "Review required"}
          </h3>
          <p>
            {d.ownerEmail} · {d.settings.village}
          </p>
          <small>
            {date(d.registeredAt)} · {d._id}
          </small>
          {d.reason && <p>{d.reason}</p>}
          {decide && (
            <div className="admin-actions">
              {actions[d.status]?.map((a) => (
                <button key={a} onClick={() => decide(d, a)}>
                  {a}
                </button>
              ))}
            </div>
          )}
        </article>
      ))}
    </>
  );
}
export default function Admin({
  brand,
  preferences,
}: {
  brand: ReactNode;
  preferences: ReactNode;
}) {
  const { pathname } = useLocation();
  return (
    <Panel
      key={pathname}
      brand={brand}
      preferences={preferences}
      path={pathname.slice(7)}
    />
  );
}
function Panel({
  path,
  brand,
  preferences,
}: {
  path: string;
  brand: ReactNode;
  preferences: ReactNode;
}) {
  const navigate = useNavigate();
  const [stats, setStats] = useState<Stats>();
  const [rows, setRows] = useState<Page<Dairy>>();
  const [events, setEvents] = useState<Page<Event>>();
  const [item, setItem] = useState<Dairy>();
  const [filter, setFilter] = useState(path === "requests" ? "pending" : "");
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);
  const [revision, refresh] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("");
  const [decision, choose] = useState<{ d: Dairy; a: string }>();
  const list = path === "requests" || path === "dairies",
    audit = path === "audit",
    id = path.startsWith("dairies/") ? path.slice(8) : "";
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(input.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [input]);
  useEffect(() => {
    if (path === "login") return;
    let active = true;
    const params = new URLSearchParams({ page: String(page) });
    if (filter) params.set(audit ? "action" : "status", filter);
    if (id) params.set("dairy", id);
    if (list) {
      params.set("sort", sort);
      if (search) params.set("q", search);
    }
    setBusy(true);
    setError("");
    const controller = new AbortController();
    const get = (route: string) =>
      api("/admin/" + route, null, undefined, controller.signal);
    Promise.all([
      get("dashboard"),
      list ? get("dairies?" + params) : undefined,
      audit || id ? get("audit?" + params) : undefined,
      id ? get("dairies/" + encodeURIComponent(id)) : undefined,
    ])
      .then(([overview, dairies, logs, detail]) => {
        if (active) {
          setStats(overview);
          setRows(dairies);
          setEvents(logs);
          setItem(detail);
        }
      })
      .catch((e) => {
        if (!active) return;
        setStats(undefined);
        if (e instanceof ApiError && [401, 403].includes(e.status))
          navigate("/admin/login", { replace: true });
        else setError("Unable to load account information. Try again.");
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [path, page, filter, sort, search, revision, navigate, audit, id, list]);
  useEffect(() => {
    if (!stats) return;
    const timer = setTimeout(
      () => navigate("/admin/login", { replace: true }),
      Math.max(0, Date.parse(stats.expires) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [stats, navigate]);
  if (path === "login")
    return (
      <div className="auth-page">
        {brand}
        <section className="card">
          <h1>DairySync Control Centre</h1>
          <SubmitForm
            onSubmit={async (f) => {
              await api("/admin/login", null, {
                email: val(f, "email"),
                password: String(f.get("password")),
              });
              sessionStorage.removeItem("identity");
              location.replace("/admin/dashboard");
            }}
          >
            <Field label="Administrator email">
              <input
                type="email"
                name="email"
                autoComplete="username"
                required
              />
            </Field>
            <Field label="Password">
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                required
              />
            </Field>
            <button className="save">Sign in</button>
          </SubmitForm>
        </section>
        {preferences}
      </div>
    );
  const result = rows ?? events;
  function decide(d: Dairy, a: string) {
    choose({ d, a });
  }
  return (
    <div className="control">
      {brand}
      <h1>DairySync Control Centre</h1>
      <nav>
        {[
          ["dashboard", "Overview"],
          ["requests", "Registration requests"],
          ["dairies", "All dairies"],
          ["audit", "Audit logs"],
            ["credentials", "Credentials"],
        ].map(([url, label]) => (
          <NavLink key={url} to={"/admin/" + url}>
            {label}
          </NavLink>
        ))}
        <button onClick={() => refresh((x) => x + 1)} disabled={busy}>
          Refresh
        </button>
        <button
          onClick={() =>
            void api("/auth/logout", null, {})
              .then(() => location.replace("/admin/login"))
              .catch(() => setError("Reconnect to sign out."))
          }
        >
          Sign out
        </button>
      </nav>
      <p role="status">{busy ? "Loading…" : error || notice}</p>
      {stats && (
        <>
          <p>
            {stats.email} ·{" "}
            <Link to="/admin/requests">
              {stats.counts.pending ?? 0} pending requests
            </Link>
          </p>
          {path==="credentials" ? <AdminCredentials/> : list || audit ? (
            <>
              <h2>
                {audit
                  ? "Audit logs"
                  : path === "requests"
                    ? "Registration requests"
                    : "All dairies"}
              </h2>
              <div className="admin-actions">
                {list && (
                  <Field label="Search name, village or email">
                    <input
                      type="search"
                      maxLength={80}
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                    />
                  </Field>
                )}
                <Field label={audit ? "Action" : "Status"}>
                  <select
                    value={filter}
                    onChange={(e) => {
                      setFilter(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">All</option>
                    {(audit
                      ? [
                          "login",
                          "login_failed",
                          "submitted",
                          "approve",
                          "reject",
                          "suspend",
                          "reactivate",
                          "legacy_approved",
                        ]
                      : statuses
                    ).map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </Field>
                {list && (
                  <Field label="Registration date">
                    <select
                      value={sort}
                      onChange={(e) => {
                        setSort(e.target.value);
                        setPage(1);
                      }}
                    >
                      <option value="newest">Newest first</option>
                      <option value="oldest">Oldest first</option>
                    </select>
                  </Field>
                )}
              </div>
              {!busy && rows && <Listings items={rows.items} decide={decide} />}
            </>
          ) : item ? (
            <>
              <Listings items={[item]} decide={decide} />
              <p>Last updated {date(item.changedAt)}</p>
              <h2>Account history</h2>
            </>
          ) : (
            <>
              <div className="admin-grid">
                {Object.entries({
                  Total: Object.values(stats.counts).reduce((a, b) => a + b, 0),
                  ...Object.fromEntries(
                    statuses.map((s) => [s, stats.counts[s] ?? 0]),
                  ),
                  "Today (UTC)": stats.received,
                }).map(([key, count]) => (
                  <Card key={key}>
                    {key}
                    <h2>{count}</h2>
                  </Card>
                ))}
              </div>
              <div className="admin-grid">
                <section>
                  <h2>Recent registrations</h2>
                  <Listings items={stats.recent} />
                </section>
                <section>
                  <h2>Recently approved</h2>
                  <Listings items={stats.approved} />
                </section>
              </div>
              <h2>Recent activity</h2>
              <Activity items={stats.events} />
            </>
          )}
          {!busy && events && <Activity items={events.items} />}
          {result && (
            <div className="admin-actions">
              <button
                disabled={busy || page === 1}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </button>
              Page {page} · {result.total} records
              <button
                disabled={busy || page * result.size >= result.total}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
      {decision && (
        <dialog
          ref={(el) => {
            if (el && !el.open) el.showModal();
          }}
          onCancel={() => choose(undefined)}
          aria-labelledby="decision"
        >
          <h2 id="decision">
            Confirm {decision.a} · {decision.d.settings.name}
          </h2>
          <p>
            {decision.d.ownerEmail} · {decision.d.settings.village}
          </p>
          <p>
            {decision.a === "approve"
              ? "The owner and authorized staff will gain access."
              : decision.a === "reject"
                ? "This decision closes the request."
                : decision.a === "suspend"
                  ? "All staff will lose online access. Offline entries will be preserved."
                  : "Staff can resume work and sync pending entries."}
          </p>
          <SubmitForm
            onSubmit={async (f) => {
              await api(
                "/admin/dairies/" + decision.d._id + "/" + decision.a,
                null,
                { version: decision.d.changedAt, reason: val(f, "reason") },
              );
              choose(undefined);
              setNotice("Account status updated.");
              refresh((x) => x + 1);
            }}
          >
            {["reject", "suspend"].includes(decision.a) && (
              <Field label="Reason shown to this dairy">
                <textarea
                  name="reason"
                  required
                  minLength={8}
                  maxLength={500}
                />
              </Field>
            )}
            <button type="button" onClick={() => choose(undefined)}>
              Cancel
            </button>
            <button className="save">Confirm {decision.a}</button>
          </SubmitForm>
        </dialog>
      )}
      {preferences}
    </div>
  );
}
