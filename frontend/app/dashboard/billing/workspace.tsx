"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { inr, type Change, type Collection, type Detail } from "./contract";
import { Pages } from "./pages";
import { PatientForm, RecordView, statusLabel } from "./record";
import {
  BillingContext, BillingError, StaleDraftError, createBillingClient, planRequired, savePdf, useBilling,
  type Paper, type Phase, type Scope,
} from "./service";
import styles from "./billing.module.css";

const date = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short",
});

function Register({ collection, create, open }: {
  collection: Collection; create: () => void; open: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const { list } = useBilling();
  const load = useCallback((cursor?: string) => list(collection, cursor), [collection, list]);
  return (
    <Pages label={collection} load={load}>{items => {
      const match = query.trim().toLowerCase();
      const visible = items.filter(item => [item.patient_name, item.patient_phone, String(item.number ?? ""), item.status, statusLabel[item.status]]
        .some(value => value.toLowerCase().includes(match)));
      return (
        <>
          <div className={styles.row}>
            <label>Search loaded {collection}
              <input type="search" autoComplete="off" placeholder="Name, phone, number or status"
                value={query} onChange={event => setQuery(event.target.value)} />
            </label>
            <button className="button" onClick={create}>New {collection === "bills" ? "bill" : "estimate"}</button>
          </div>
          {!visible.length && <p role="status">{items.length ? "No matches in the loaded records." : `No ${collection} yet.`}</p>}
          {visible.length > 0 && (
            <ul className={styles.list}>
              {visible.map(item => (
                <li key={item.id}>
                  <button className={styles.entry} onClick={() => open(item.id)}>
                    <span>
                      <strong>{item.patient_name}</strong>{item.patient_phone && ` · ${item.patient_phone}`}
                      <small>{date.format(new Date(item.created_at))} IST</small>
                    </span>
                    <span className={styles.badge}>{item.number !== null && `#${item.number} · `}{statusLabel[item.status]}</span>
                    <strong>{inr(item.total_paise)}</strong>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      );
    }}</Pages>
  );
}

export function Workspace({ manager, scope }: { manager: boolean; scope: Scope }) {
  const [visible, setVisible] = useState(true);
  const [phase, setPhase] = useState<Phase>("active");
  const [client] = useState(() => createBillingClient(scope, setPhase));
  useEffect(() => {
    // Hide immediately on tab/window changes, preserving the form only for the same user and clinic.
    function pause() {
      flushSync(client.pause);
    }
    function check() {
      if (document.hidden) pause();
      else flushSync(() => { void client.verify(); });
    }
    // Unmount the register and forms before a browser back/forward cache snapshot.
    function hide() {
      client.pause();
      flushSync(() => setVisible(false));
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    window.addEventListener("blur", pause);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    if (document.hidden) client.pause();
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("blur", pause);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [client]);
  if (!visible) return null;
  if (phase === "expired" || phase === "plan-required") return (
    <section className={styles.panel}>
      <p role="alert">{phase === "plan-required" ? planRequired : "Your session changed or couldn’t be verified. Billing has been cleared."}</p>
      <button className="text-link" onClick={() => window.location.reload()}>Refresh and check your account</button>
    </section>
  );
  return (
    <BillingContext.Provider value={client}>
      {phase === "checking" && <p role="status">Checking your account…</p>}
      <div hidden={phase !== "active"} inert={phase !== "active"}><Session manager={manager} /></div>
    </BillingContext.Provider>
  );
}

const preparing = "Preparing your private PDF…";

function Session({ manager }: { manager: boolean }) {
  const [collection, setCollection] = useState<Collection>("bills");
  const [view, setView] = useState<"list" | "new" | Detail>("list");
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [needsReview, setNeedsReview] = useState(false);
  const { record, finalize, patientPdf } = useBilling();
  const downloadController = useRef<AbortController | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  const title = collection === "bills" ? "bill" : "estimate";

  useEffect(() => () => downloadController.current?.abort(), []);

  function navigate(target: "list" | "new", next = collection) {
    setView(target);
    setNeedsReview(false);
    setCollection(next);
    setError("");
    setMessage("");
    setRevision(n => n + 1);
    notice.current?.focus();
  }

  async function run(progress: string, success: string, operation: () => Promise<void>) {
    setBusy(progress);
    setMessage("");
    setError("");
    try {
      await operation();
      setMessage(success);
      return true;
    } catch (reason) {
      if (reason instanceof StaleDraftError) setNeedsReview(true);
      setError(reason instanceof BillingError ? reason.message :
        "Couldn’t confirm the result. Check the latest record before trying again.");
      return false;
    } finally {
      setBusy("");
      notice.current?.focus();
    }
  }

  function open(id: string) {
    return run(`Loading ${title}…`, "", async () => {
      setView(await record({ action: "open", id, collection }));
      setNeedsReview(false);
      setRevision(n => n + 1);
    });
  }

  function save(cmd: Change, success: string) {
    return run("Saving…", success, async () => setView(await record(cmd)));
  }

  function download(item: Detail, format: Paper) {
    const controller = new AbortController();
    downloadController.current = controller;
    void run(preparing, "PDF download started.", async () => {
      try {
        const blob = await patientPdf(title, item.id, format, controller.signal);
        controller.signal.throwIfAborted();
        savePdf(blob, `${title}-${item.number}-${format}.pdf`);
      } catch (reason) {
        if (controller.signal.aborted) throw new BillingError("Download stopped. You can request the PDF again.");
        if (reason instanceof BillingError) throw reason;
        throw new BillingError("Couldn’t download the PDF. Refresh the record and request another copy.");
      } finally {
        downloadController.current = null;
      }
    });
  }

  return (
    <>
      <div tabIndex={-1} ref={notice} className={styles.notice}>
        <p role="status">{busy || message}</p>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {busy === preparing && (
          <button className="text-link" onClick={() => downloadController.current?.abort()}>Stop waiting</button>
        )}
      </div>
      <fieldset disabled={!!busy} className={styles.stack} aria-label="Billing workspace" spellCheck={false} translate="no">
        {view === "list" ? (
          <>
            <div className={styles.row}>
              <div className="filters">
                {(["bills", "estimates"] as const).map(value => (
                  <button key={value} aria-pressed={value === collection} onClick={() => navigate("list", value)}>
                    {value === "bills" ? "Bills" : "Estimates"}
                  </button>
                ))}
              </div>
              <button className="text-link" onClick={() => navigate("list")}>Refresh list</button>
            </div>
            <section className={`${styles.panel} ${styles.stack}`} aria-label={collection}>
              <Register key={revision} collection={collection} create={() => navigate("new")} open={open} />
            </section>
          </>
        ) : (
          <>
            <div className={styles.row}>
              <button className="text-link" onClick={() => navigate("list")}>← Back to {collection}</button>
              {view !== "new" && <button className="text-link" onClick={() => open(view.id)}>Refresh {title}</button>}
            </div>
            {view === "new" ? (
              <section className={`${styles.panel} ${styles.stack}`}>
                <h2>New {title}</h2>
                <PatientForm collection={collection} save={save} close={() => navigate("list")} />
              </section>
            ) : !needsReview && (
              <RecordView key={`${view.id}-${revision}`} item={view} manager={manager} save={save}
                download={format => download(view, format)}
                finalize={() => run("Finalising bill…", "Bill finalised.", async () => setView(await finalize(view.id, view.revision)))} />
            )}
          </>
        )}
      </fieldset>
    </>
  );
}
