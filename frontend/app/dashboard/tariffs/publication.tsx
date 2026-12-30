import { Download, Globe, Printer } from "lucide-react";
import { useState } from "react";
import { base, type Overview } from "./review";
import s from "./tariffs.module.css";

type Act = (path: string, payload: object, message: string) => Promise<boolean>;

function RateDetail({ label, rate }: { label: string; rate: Overview["changes"][number]["before"] }) {
  return (
    <div>
      <p className={s.hint}>{label}</p>
      {rate ? (
        <>
          <p><strong>₹{rate.standard_rate_inr}</strong> · {rate.category}</p>
          {(["en", "mr", "hi"] as const).map((language) => (
            <div key={language} lang={language}>
              <p>{rate[`name_${language}`]}</p>
              {rate[`description_${language}`] && <p className={s.hint}>{rate[`description_${language}`]}</p>}
            </div>
          ))}
        </>
      ) : <p>Not listed</p>}
    </div>
  );
}

export function Publication({ draft, act }: { draft: Overview; act: Act }) {
  const [confirmed, setConfirmed] = useState(false);
  const { version, changes, revision, draft_id } = draft;
  return (
    <section className={`${s.panel} ${s.stack}`} id="draft" tabIndex={-1} aria-labelledby="draft-heading">
      <div className={s.between}>
        <h2 id="draft-heading">Whole draft</h2>
        <span className={s.badge}>Version {version} · Revision {revision}</span>
      </div>
      {changes.length === 0 ? (
        <p>No unpublished changes. Apply reviewed services to see them here.</p>
      ) : (
        <>
          <p>{changes.length} {changes.length === 1 ? "change" : "changes"} compared with the published list, including edits outside this import.</p>
          <div>
            {changes.map(({ code, before, after }) => (
              <div key={code} className={s.change}>
                <div><strong>{code}</strong><p>{!before ? "Added" : !after ? "Removed" : "Updated"}</p></div>
                <RateDetail label="Published" rate={before} />
                <RateDetail label="Draft" rate={after} />
              </div>
            ))}
          </div>
          <p className={s.warning}>
            Check unfinished bills before publishing. This version cannot be edited once published.
            {draft.website_live ? " Website rates will change immediately." : " The website will stay hidden."}
            {" "}Replace the printed poster when the new PDF is ready.
          </p>
          <div className={s.between}>
            <label className={s.confirm}>
              <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
              I’ve reviewed the whole draft for version {version}.
            </label>
            <button className="button" disabled={!confirmed} onClick={async () => {
              setConfirmed(false);
              await act("/publish", { draft_id, revision }, `Version ${version} published. Check the poster below.`);
            }}>Publish version {version}</button>
          </div>
        </>
      )}
    </section>
  );
}

export function Outputs({ draft, act }: { draft: Overview; act: Act }) {
  const { live_version: version, website_live: live, poster, owner } = draft;
  return (
    <section id="outputs" tabIndex={-1} className={`${s.panel} ${s.stack}`} aria-labelledby="output-heading">
      <h2 id="output-heading">Website &amp; poster</h2>
      <div className={s.columns}>
        <div className={s.stack}>
          <h3><Globe size={19} aria-hidden /> Website {live ? "live" : "hidden"}</h3>
          {version === null ? <p>Publish a version before activating your website.</p>
            : live ? <p>Patients can see version {version}.</p>
              : !owner ? <p>Ask the clinic owner to activate the website.</p>
                : (
                  <>
                    <p>Version {version} is published. The clinic profile and rates remain private until activation.</p>
                    <div><button className={s.secondary} onClick={() => {
                      if (window.confirm(`Make the clinic website and version ${version} rates public?`)) {
                        void act("/activate", { version }, "Website activated. A new poster with the website QR code is being prepared.");
                      }
                    }}>Activate website</button></div>
                  </>
                )}
        </div>
        <div className={s.stack}>
          <h3><Printer size={19} aria-hidden /> A4 poster</h3>
          {version === null ? <p>Publishing queues a printable PDF of the same rates.</p>
            : !poster ? <p>No poster available for version {version}.</p>
              : poster.version !== version ? (
                <p className={s.warning}>Poster version {poster.version} is out of date. Version {version} is published.</p>
              ) : poster.status === "failed" ? (
                <>
                  <p>Poster generation failed for version {version}. Retry without republishing.</p>
                  <div><button className={s.secondary} onClick={() => act("/poster", { version, action: "retry" }, "Poster retry requested.")}>
                    Retry poster
                  </button></div>
                </>
              ) : poster.status === "ready" ? (
                <>
                  <div><a href={`${base}/poster?version=${version}`} className="text-link" download>
                    <Download size={18} aria-hidden /> Download A4 poster · v{version}
                  </a></div>
                  {poster.displayed ? <p>Displayed at the clinic · version {version}</p> : (
                    <>
                      <p>Print and replace the old poster before confirming.</p>
                      <div><button className={s.secondary} onClick={() =>
                        act("/poster", { version, action: "displayed" }, `Poster version ${version} marked as displayed.`)}>
                        Mark as displayed
                      </button></div>
                    </>
                  )}
                </>
              ) : <p role="status">Preparing poster version {version}…</p>}
        </div>
      </div>
    </section>
  );
}

export function AdminAccess({ act }: { act: Act }) {
  const [email, setEmail] = useState("");
  return (
    <details className={s.panel}>
      <summary>Tariff administrators</summary>
      <p>Grant an existing staff member permission to import, edit and publish tariffs and manage posters. Only the owner can activate the website.</p>
      <form className={s.actions} onSubmit={async (event) => {
        event.preventDefault();
        const enabled = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "grant";
        const action = enabled ? "Grant tariff administration to" : "Remove tariff administration from";
        if (window.confirm(`${action} ${email}?`) && await act("/admin", { email, enabled }, "Tariff access updated.")) {
          setEmail("");
        }
      }}>
        <label>Staff email address
          <input type="email" value={email} required onChange={(event) => setEmail(event.target.value)} />
        </label>
        <button className={s.secondary} value="grant">Grant access</button>
        <button className={s.danger} value="revoke">Revoke access</button>
      </form>
    </details>
  );
}
