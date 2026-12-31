"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { Imports, Warnings } from "./imports";
import { AdminAccess, Outputs, Publication } from "./publication";
import { type Edit, type Job, type Overview } from "./review";
import { Mapping, ReviewGrid } from "./review-grid";
import { getJob, ImportProblem, overview, problem, send, upload } from "./service";
import s from "./tariffs.module.css";

type Applied = Pick<Job["counts"], "added" | "updated" | "unchanged" | "excluded">;
type View = { draft: Overview; job: Job | null; offset: number; applied?: Applied };
async function load(id?: string, offset = 0): Promise<View> {
  const [draft, job] = await Promise.all([overview(), id ? getJob(id, offset) : null]);
  return { draft, job, offset };
}

function processing(status?: string) {
  return status === "running" || status === "queued";
}

const messages = {
  save: "Row saved.", add: "Service added to review.", map: "Columns submitted.",
  approve: "Eligible translations approved.", retry: "Retry requested.", cancel: "Import cancelled.",
  refresh: "Matches refreshed. Check the updated results before applying.",
};

export function Workspace() {
  const [view, setView] = useState<View | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<ImportProblem | null>(null);
  const alert = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const draft = view?.draft;
  const job = view?.job;
  const offset = view?.offset ?? 0;

  useEffect(() => {
    let cancelled = false;
    load().then((result) => {
      if (!cancelled) setView(result);
    }).catch((cause) => {
      if (!cancelled) setError(problem(cause));
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);

  // Poll only asynchronous work. Never replace an open review or a draft being
  // confirmed with a newer revision from a background poster status request.
  useEffect(() => {
    if (pending || error || !view) return;
    const { job, draft, offset } = view;
    const pollingJob = job && processing(job.status);
    if (!pollingJob && !processing(draft.poster?.status)) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        if (pollingJob) {
          const next = await load(job.job_id, offset);
          if (!cancelled && !busy.current) setView(next);
        } else {
          const latest = await overview();
          if (cancelled || busy.current) return;
          if (latest.live_version !== draft.live_version) throw new ImportProblem("Another version was published.", 409);
          setView({ ...view, draft: { ...draft, poster: latest.poster } });
        }
      } catch (cause) {
        if (!cancelled && !busy.current) setError(problem(cause));
      }
    }, 3000);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [view, pending, error]);

  async function run(work: () => Promise<View>, message: string, focus?: string) {
    if (busy.current) return false;
    busy.current = true;
    setPending(true);
    setError(null);
    setNotice("");
    try {
      const next = await work();
      setView(next);
      setNotice(message);
      if (focus) requestAnimationFrame(() => document.getElementById(focus)?.focus());
      return true;
    } catch (cause) {
      setError(problem(cause));
      return false;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const refresh = () => run(() => load(job?.job_id, offset), "Latest rates loaded. Compare changes before continuing.");

  function act(path: string, payload: object, message: string) {
    return run(async () => {
      await send(path, path === "/admin" ? "PATCH" : "POST", payload);
      return load(job?.job_id, offset);
    }, message, path === "/publish" ? "outputs" : undefined);
  }

  function save(edit: Edit) {
    if (!job) return Promise.resolve(false);
    return run(async () => {
      await send(`/${encodeURIComponent(job.job_id)}`, "PATCH", { ...edit, review_revision: job.review_revision });
      return load(job.job_id, ["retry", "map"].includes(edit.action) ? 0 : offset);
    }, messages[edit.action]);
  }

  const expired = error?.status === 401;
  const denied = error?.status === 403;
  const conflict = error?.status === 409;
  return (
    <div className={`${s.workspace} ${s.stack}`}>
      <div className={s.banner}>
        <div>
          <p className="eyebrow">Clinic tariffs</p>
          <h1>Manage tariffs</h1>
          <p>Import a rate card, review it in three languages and publish when ready.</p>
        </div>
        {draft && !expired && !denied && (
          <nav aria-label="Tariff sections">
            <a href="#draft">Draft v{draft.version} · rev {draft.revision}</a>
            <a href="#outputs">{draft.live_version === null ? "Not yet published" : `Published v${draft.live_version}`}</a>
            <a href="#outputs">{draft.website_live ? "Website live" : "Website hidden"}</a>
          </nav>
        )}
      </div>
      <div className={s.status} role="status">
        {pending ? "Updating tariffs…" : !draft && !error ? "Loading tariffs…" : notice}
      </div>
      {error && (
        <div role="alert" tabIndex={-1} className={s.warning} ref={alert}>
          {expired ? (
            <>
              <p>Your session expired. Sign in and resume from the last saved row. Unsaved edits won’t carry over.</p>
              <a href="/login?error=expired" className="text-link">Sign in again</a>
            </>
          ) : denied ? <p>Tariff access is unavailable. Ask the clinic owner to check your permissions.</p> : (
            <>
              <p>{error.message}</p>
              {conflict && <p>Another edit may have changed this review or draft. Refreshing may replace unsaved edits. Compare the latest rates before retrying.</p>}
              <button className="text-link" onClick={refresh}><RefreshCw size={16} aria-hidden />
                {conflict ? "Refresh and compare" : "Refresh status"}
              </button>
            </>
          )}
          {error.requestId && <p>Request ID: {error.requestId}</p>}
        </div>
      )}
      {draft && !expired && !denied && (
        <fieldset className={s.stack} disabled={pending || conflict} aria-label="Tariff management" aria-busy={pending}>
          {view.applied && <p className={s.status}>
            {view.applied.added} added · {view.applied.updated} updated · {view.applied.unchanged} unchanged · {view.applied.excluded} excluded
          </p>}
          {!job ? (
            <Imports jobs={draft.jobs}
              resume={(id) => run(() => load(id), "Saved import opened.", "review")}
              start={(file, key) => run(async () => {
                const result = await upload(file, key);
                return load(result.job_id);
              }, "Rate card received.", "review")} />
          ) : (
            <section className={`${s.panel} ${s.stack}`} id="review" tabIndex={-1} aria-labelledby="review-heading">
              <div className={s.between}>
                <h2 id="review-heading">Review import</h2>
                <button className="text-link" onClick={() => run(() => load(), "Saved progress is available under imports.")}>
                  <ArrowLeft size={16} aria-hidden /> Back to imports
                </button>
              </div>
              <div className={s.between}>
                <p className={s.hint}>Import {job.job_id.slice(0, 8)} · Review revision {job.review_revision} · {job.status}</p>
                {!["cancelled", "applied"].includes(job.status) && (
                  <button className={s.danger} onClick={() => {
                    if (window.confirm("Cancel this import? You will lose this review. The draft won’t change.")) {
                      void save({ action: "cancel" });
                    }
                  }}>Cancel import</button>
                )}
              </div>
              {processing(job.status) && <p role="status">Processing the rate card… You can leave and resume later.</p>}
              {job.status === "mapping" && (
                <>
                  {job.mapping_sheet && <p>Sheet: <strong>{job.mapping_sheet}</strong></p>}
                  <Mapping key={job.review_revision} headers={job.headers} save={save} />
                </>
              )}
              {job.status === "failed" && (
                <div className={s.warning}>
                  <p>{job.error === "AI_NOT_CONFIGURED" ? "AI is unavailable. Use a trilingual spreadsheet." : job.error || "The import failed."}</p>
                  <button className="text-link" onClick={() => save({ action: "retry" })}>Retry import</button>
                </div>
              )}
              {job.status === "review" && (
                <>
                  <Warnings warnings={[...new Set([...draft.warnings, ...job.warnings])]} owner={draft.owner} />
                  <ReviewGrid job={job} draft={draft} offset={offset} save={save}
                    navigate={(next) => run(() => load(job.job_id, next), "Review page loaded.", "review")}
                    apply={() => run(async () => {
                      const { draft_id, revision, review_revision } = job;
                      const applied = await send<Applied>(`/${encodeURIComponent(job.job_id)}/apply`, "POST", { draft_id, revision, review_revision });
                      return { ...await load(), applied };
                    }, "Applied to the draft. Review all changes before publishing.", "draft")} />
                </>
              )}
              {job.status === "applied" && <p>This import has already been applied to the draft.</p>}
              {job.status === "cancelled" && <p>Import cancelled. Go back to start a new import.</p>}
            </section>
          )}
          {job?.status !== "review" && <Warnings warnings={draft.warnings} owner={draft.owner} />}
          <Publication key={`${draft.draft_id}:${draft.revision}`} draft={draft} act={act} />
          <Outputs draft={draft} act={act} />
          {draft.owner && <AdminAccess act={act} />}
        </fieldset>
      )}
    </div>
  );
}
