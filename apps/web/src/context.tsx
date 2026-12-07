import { createContext, useContext } from "react";
import { defaults, type Entry, type Settings } from "@dudhdairy/domain";
import type { Identity, Store, Work } from "./store";
export type Workspace = {
  db: Store;
  identity: Identity;
  rows: Entry[];
  outbox: Work[];
  refresh: () => Promise<void>;
  act: (action: unknown) => Promise<Entry>;
  notify: (text: string) => void;
  settings: Settings;
  busy: boolean;
};
export const WorkspaceContext = createContext<Workspace | null>(null);
export function useWorkspace() {
  const c = useContext(WorkspaceContext);
  if (!c) throw new Error("Workspace unavailable");
  return c;
}
export function settingsOf(rows: Entry[]): Settings {
  return { ...defaults, ...rows.find((r) => r.kind === "settings")?.data };
}
