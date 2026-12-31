import { useEffect, useState, type ReactNode } from "react";
import { BillingError, type Page } from "./service";
import styles from "./billing.module.css";

// Mount a new list when changing source. Never put patient names or filters in the URL.
export function Pages<T extends { id: string }>({ load, label, children }: {
  load: (cursor?: string) => Promise<Page<T>>;
  label: string;
  children: (items: T[]) => ReactNode;
}) {
  const [page, setPage] = useState<Page<T> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!loading) return;
    let active = true;
    load(page?.next_cursor ?? undefined).then(result => {
      if (!active) return;
      const items = new Map(page?.items.map(item => [item.id, item]));
      result.items.forEach(item => items.set(item.id, item));
      setLoading(false);
      setPage({ ...result, items: Array.from(items.values()) });
      setError("");
    }).catch(reason => {
      if (!active) return;
      setLoading(false);
      setError(reason instanceof BillingError ? reason.message : `Couldn’t load ${label}. Try again.`);
    });
    return () => { active = false; };
  }, [label, load, loading, page]);

  return (
    <>
      {page && children(page.items)}
      {loading && <p role="status">Loading {label}…</p>}
      {!loading && error && <p role="alert" className={styles.error}>{error}</p>}
      {!loading && (error || page?.next_cursor) && (
        <button className="text-link" type="button" onClick={() => setLoading(true)}>
          {error ? "Try again" : `Load more ${label}`}
        </button>
      )}
    </>
  );
}
