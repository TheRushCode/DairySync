import {
  Children,
  cloneElement,
  isValidElement,
  useId,
  useState,
  useRef,
  type ReactNode,
  type FormEvent,
  type ReactElement,
} from "react";
import { useTranslation } from "react-i18next";
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const { t } = useTranslation(),
    id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{t(label)}</label>
      {Children.map(children, (child) =>
        isValidElement(child) &&
        ["input", "select", "textarea"].includes(String(child.type))
          ? cloneElement(child as ReactElement<{ id: string }>, { id })
          : child,
      )}
    </div>
  );
}
export function Heading({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="heading">
      <div>
        <h1>{t(title)}</h1>
        {description && <p>{description}</p>}
      </div>
      {children}
    </div>
  );
}
export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <section className={"card " + className}>{children}</section>;
}
export function Stat({ label, value }: { label: string; value: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="stat">
      <span>{t(label)}</span>
      <strong>{value}</strong>
    </div>
  );
}
export function SubmitForm({
  children,
  onSubmit,
  className = "",
  resetOnSuccess = false,
}: {
  children: ReactNode;
  onSubmit: (data: FormData) => Promise<void>;
  className?: string;
  resetOnSuccess?: boolean;
}) {
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    const form = e.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError("");
    try {
      await onSubmit(data);
      if (resetOnSuccess) form.reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Operation failed");
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  }
  return (
    <form className={className} onSubmit={submit}>
      <fieldset disabled={busy}>{children}</fieldset>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {busy && <p role="status">Saving…</p>}
    </form>
  );
}
export function Pager({
  count,
  page,
  setPage,
}: {
  count: number;
  page: number;
  setPage: (p: number) => void;
}) {
  return (
    <div className="pager">
      <button disabled={!page} onClick={() => setPage(page - 1)}>
        Previous
      </button>
      <span>
        {page + 1} / {Math.max(1, Math.ceil(count / 20))}
      </span>
      <button
        disabled={(page + 1) * 20 >= count}
        onClick={() => setPage(page + 1)}
      >
        Next
      </button>
    </div>
  );
}
export const val = (f: FormData, k: string) => String(f.get(k) || "");
