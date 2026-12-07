import Dexie, { type Table } from "dexie";
import {
  deliverySchema,
  mutationSchema,
  journal,
  type Delivery,
  type Entry,
  type Mutation,
} from "@dudhdairy/domain";
export type Identity = {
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
  ) {
    super(message);
  }
}
export async function api(
  path: string,
  identity: Identity | null,
  body?: unknown,
) {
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
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json();
  if (!response.ok)
    throw new ApiError(data.error || "Request failed", response.status);
  return data;
}
export async function saveDelivery(db: Store, i: Identity, delivery: Delivery) {
  if (Date.parse(i.expires) <= Date.now())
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
  const key = "command-" + JSON.stringify(action);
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
