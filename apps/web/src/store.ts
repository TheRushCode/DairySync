import Dexie, { type Table } from "dexie";
import {
  deliverySchema,
  mutationSchema,
  commandSchema,
  registrationSchema,
  loginSchema,
  memberSchema,
  resetSchema,
  verificationSchema,
  resendSchema,
  forgotSchema,
  journal,
  type Delivery,
  type Entry,
  type Mutation,
} from "@dairysync/domain";
export type Identity = {
  status?: string;
  user: string;
  dairy: string;
  device: string;
  role: string;
  expires: string;
  demo: boolean;
};
export type Work = {
  key: string;
  mutation: Mutation;
  state: string;
  message?: string;
  attempts: number;
  next: number;
  created: string;
};
export class Store extends Dexie {
  rows!: Table<Entry, string>;
  outbox!: Table<Work, string>;
  projections!: Table<
    { id: string; farmer: string; lines: ReturnType<typeof journal> },
    string
  >;
  meta!: Table<{ key: string; value: any }, string>;
  constructor(identity: Identity) {
    super("dd-" + identity.user + "-" + identity.dairy);
    this.version(1).stores({
      rows: "id,kind,seq",
      outbox: "key,state,next",
      projections: "id,farmer",
      meta: "key",
    });
    this.on("ready", async () => {
      const old = (await this.meta.toArray()).filter((r) =>
        r.key.startsWith("command-{"),
      );
      for (const row of old) {
        const key = await commandKey(row.key.slice("command-".length));
        await this.transaction("rw", this.meta, async () => {
          if (!(await this.meta.get(key)))
            await this.meta.put({ key, value: row.value });
          await this.meta.delete(row.key);
        });
      }
    });
  }
}
export function device() {
  let d = localStorage.getItem("device");
  if (!d) {
    d = crypto.randomUUID();
    localStorage.setItem("device", d);
  }
  return d;
}
export function savedIdentity(): Identity | null {
  try {
    return JSON.parse(sessionStorage.getItem("identity") || "null");
  } catch {
    return null;
  }
}
export function saveIdentity(i: Identity) {
  sessionStorage.setItem("identity", JSON.stringify(i));
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public retryAfter?: number,
  ) {
    super(message);
  }
}
export async function api(
  path: string,
  identity: Identity | null,
  body?: unknown,
  signal?: AbortSignal,
) {
  const schema = {
    "/command": commandSchema,
    "/auth/register": registrationSchema,
    "/auth/login": loginSchema,
    "/members": memberSchema,
    "/auth/reset-password": resetSchema,
    "/auth/verify-email": verificationSchema,
    "/auth/resend-otp": resendSchema,
    "/auth/forgot-password": forgotSchema,
  }[path];
  if (schema) {
    const parsed = schema.safeParse(body);
    if (!parsed.success)
      throw new Error("Invalid input. Check fields, lengths and precision.");
    body = parsed.data;
  }
  const response = await fetch("/api" + path, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(identity
        ? {
            "X-Workspace":
              identity.user + "/" + identity.dairy + "/" + identity.device,
          }
        : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
      : AbortSignal.timeout(20000),
  });
  const data = await response.json();
  if (identity && data.code === "DAIRY_BLOCKED")
    window.dispatchEvent(
      new CustomEvent("dairy-blocked", { detail: identity }),
    );
  if (!response.ok)
    throw new ApiError(
      data.error || "Request failed",
      response.status,
      data.code,
      data.retryAfter ||
        Number(response.headers.get("Retry-After")) ||
        undefined,
    );
  return data;
}
export async function saveDelivery(db: Store, i: Identity, delivery: Delivery) {
  if (i.status !== "approved" || !(Date.parse(i.expires) > Date.now()))
    throw new Error(
      "Sign in again to renew offline access. Pending entries are preserved.",
    );
  const valid = deliverySchema.parse(delivery),
    key = crypto.randomUUID(),
    created = new Date().toISOString();
  const mutation: Mutation = { key, version: 1, delivery: valid };
  await db.transaction("rw", db.rows, db.projections, db.outbox, async () => {
    await db.rows.add({
      id: key,
      kind: "localMilk",
      data: valid,
      seq: 0,
      actor: i.user,
      device: i.device,
      received: created,
    });
    await db.projections.add({
      id: key,
      farmer: valid.farmer,
      lines: journal("milk", valid.amount),
    });
    await db.outbox.add({
      key,
      mutation,
      state: "pending",
      attempts: 0,
      next: 0,
      created,
    });
  });
  return key;
}
export async function pull(db: Store, i: Identity) {
  let more = true;
  while (more) {
    const cursor = (await db.meta.get("cursor"))?.value || 0;
    const result = await api("/changes?cursor=" + cursor, i);
    await db.transaction(
      "rw",
      db.rows,
      db.meta,
      db.projections,
      db.outbox,
      async () => {
        await db.rows.bulkPut(result.rows);
        for (const row of result.rows) {
          if (row.kind === "milk") {
            await db.projections.delete(row.id);
            await db.outbox.update(row.id, { state: "acknowledged" });
          }
          if (row.kind === "review" && row.data.state !== "open") {
            await db.outbox.update(row.data.mutation.key, {
              state: "acknowledged",
              message: "Review resolved",
            });
            if (row.data.state === "dismiss") {
              await db.rows.delete(row.data.mutation.key);
              await db.projections.delete(row.data.mutation.key);
            }
          }
        }
        await db.meta.put({ key: "cursor", value: result.cursor });
      },
    );
    more = result.more;
  }
}
export async function sync(db: Store, i: Identity) {
  await navigator.locks.request(db.name + "-sync", async () => {
    const eligible = (await db.outbox.toArray())
      .filter(
        (w) =>
          ["pending", "syncing", "retryable failure"].includes(w.state) &&
          w.next <= Date.now(),
      )
      .slice(0, 50);
    const pending = await db.outbox
      .filter((w) => w.state !== "acknowledged")
      .count();
    try {
      await db.transaction("rw", db.outbox, async () => {
        for (const w of eligible)
          await db.outbox.update(w.key, { state: "syncing" });
      });
      const result = await api("/sync", i, {
        pending,
        mutations: eligible.map((w) => w.mutation),
      });
      await db.transaction("rw", db.outbox, async () => {
        for (const ack of result.outcomes)
          await db.outbox.update(ack.key, {
            state: ack.state,
            message: ack.message,
          });
      });
      await pull(db, i);
      await api("/sync", i, {
        pending: await db.outbox
          .filter((w) => w.state !== "acknowledged")
          .count(),
        mutations: [],
      });
    } catch (e) {
      await db.transaction("rw", db.outbox, async () => {
        for (const w of eligible) {
          const attempts = w.attempts + 1;
          await db.outbox.update(w.key, {
            state: "retryable failure",
            attempts,
            message: e instanceof Error ? e.message : "Sync failed",
            next:
              Date.now() +
              Math.min(60000, 1000 * 2 ** Math.min(attempts, 6)) +
              Math.random() * 1000,
          });
        }
      });
      throw e;
    }
  });
}
export async function runCommand(db: Store, i: Identity, action: unknown) {
  // Persist the key before sending so a lost response can be retried safely.
  const key = await commandKey(JSON.stringify(action));
  // Migrate an existing retry key without retaining its plaintext bank/UPI fields.
  const legacy = "command-" + JSON.stringify(action);
  await db.transaction("rw", db.meta, async () => {
    const old = await db.meta.get(legacy);
    if (old && !(await db.meta.get(key)))
      await db.meta.put({ key, value: old.value });
    await db.meta.delete(legacy);
  });
  let cached = await db.meta.get(key);
  if (!cached) {
    cached = { key, value: crypto.randomUUID() };
    await db.meta.put(cached);
  }
  const result = await api("/command", i, { key: cached.value, action });
  await pull(db, i);
  await db.meta.delete(key);
  return result as Entry;
}
async function commandKey(serialized: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(serialized),
  );
  return (
    "command-sha256-" +
    Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("")
  );
}
export function download(name: string, value: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function recoverPending(
  db: Store,
  i: Identity,
  raw: any,
  commit = false,
) {
  if (
    raw.version !== 1 ||
    raw.user !== i.user ||
    raw.dairy !== i.dairy ||
    !Array.isArray(raw.outbox) ||
    raw.outbox.length > 10000
  )
    throw new Error(
      "Pending backup belongs to another account or has an unsupported format",
    );
  const mutations = raw.outbox
    .filter((w: any) => w.state !== "acknowledged")
    .map((w: any) => mutationSchema.parse(w.mutation));
  return db.transaction("rw", db.rows, db.projections, db.outbox, async () => {
    let missing = 0;
    for (const m of mutations) {
      const existing = await db.outbox.get(m.key);
      if (existing) {
        if (JSON.stringify(existing.mutation) !== JSON.stringify(m))
          throw new Error("Conflicting mutation ID");
        continue;
      }
      if ((await db.rows.get(m.key))?.kind === "milk") continue;
      missing++;
      if (commit) {
        const received = new Date().toISOString();
        await db.rows.put({
          id: m.key,
          kind: "localMilk",
          seq: 0,
          data: m.delivery,
          actor: i.user,
          device: i.device,
          received,
        });
        await db.projections.put({
          id: m.key,
          farmer: m.delivery.farmer,
          lines: journal("milk", m.delivery.amount),
        });
        await db.outbox.add({
          key: m.key,
          mutation: m,
          state: "pending",
          attempts: 0,
          next: 0,
          created: received,
        });
      }
    }
    return missing;
  });
}
