import { useState } from "react";
import { inr, type Change, type Collection, type Detail, type Summary } from "./contract";
import { ChargeForm } from "./charges";
import type { Paper } from "./service";
import styles from "./billing.module.css";

export const statusLabel = {
  draft: "Draft", issued: "Issued", consented: "Consent recorded", declined: "Consent declined",
  finalized: "Finalised", cancelled: "Cancelled",
} satisfies Record<Summary["status"], string>;

export type Save = (cmd: Change, success: string) => Promise<boolean>;

export function PatientForm({ collection, save, close, item }: {
  collection: Collection; save: Save; close: () => void; item?: Detail;
}) {
  return (
    <form method="post" autoComplete="off" className={styles.stack} onSubmit={async event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const patient = { patient_name: String(data.get("patient")), patient_phone: String(data.get("phone")) };
      if (item) {
        if (await save({ action: "edit", id: item.id, ...patient }, "Patient details saved.")) close();
      } else if (collection === "bills") {
        await save({ action: "createBill", ...patient }, "Bill draft created. Add charges below.");
      } else {
        await save({ action: "createEstimate", ...patient, reason: String(data.get("reason")) }, "Estimate draft created. Add items below.");
      }
    }}>
      <div className={styles.grid}>
        <label>Patient name
          <input name="patient" required pattern=".*\S.*" maxLength={160} defaultValue={item?.patient_name} />
        </label>
        <label>Phone (optional)
          <input type="tel" name="phone" maxLength={30} defaultValue={item?.patient_phone} />
        </label>
      </div>
      {collection === "estimates" && <label>Reason for estimate<input name="reason" required pattern=".*\S.*" maxLength={1000} /></label>}
      <div className={styles.buttons}>
        <button className="button">{item ? "Save patient" : "Create draft"}</button>
        <button type="button" className="text-link" onClick={close}>Cancel</button>
      </div>
    </form>
  );
}

function Decision({ item, save }: { item: Detail; save: Save }) {
  return (
    <form className={`${styles.panel} ${styles.stack}`} method="post" autoComplete="off" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const decision = data.get("decision") === "consented" ? "consented" : "declined";
      const method = data.get("method") === "signed_paper" ? "signed_paper" : "signed_screen";
      if (window.confirm(`Record ${decision === "consented" ? "consent" : "refusal"} for estimate #${item.number}? This decision cannot be edited.`)) {
        void save({ action: "decision", id: item.id, decision, method, name: String(data.get("signer")), relation: String(data.get("relation")) },
          "Decision recorded. Download a fresh PDF to include it.");
      }
    }}>
      <h3>Patient decision</h3>
      <p>Record the signed decision from the patient or their representative.</p>
      <div className={styles.grid}>
        <label>Signer’s name<input name="signer" required pattern=".*\S.*" maxLength={160} /></label>
        <label>Relationship to patient<input name="relation" required pattern=".*\S.*" maxLength={100} placeholder="e.g. Self" /></label>
        <label>Signing method
          <select required name="method" defaultValue="">
            <option value="" disabled>Choose a method</option>
            <option value="signed_paper">Signed on paper</option>
            <option value="signed_screen">Signed on screen</option>
          </select>
        </label>
        <label>Decision
          <select required name="decision" defaultValue="">
            <option value="" disabled>Choose a decision</option>
            <option value="consented">Consented</option>
            <option value="declined">Declined</option>
          </select>
        </label>
      </div>
      <div><button className="button">Record decision</button></div>
    </form>
  );
}

function CancelBill({ item, save }: { item: Detail; save: Save }) {
  return (
    <details className={styles.panel}>
      <summary>Cancel bill</summary>
      <form className={styles.stack} method="post" autoComplete="off" onSubmit={event => {
        event.preventDefault();
        const reason = String(new FormData(event.currentTarget).get("reason"));
        if (window.confirm(`Cancel bill #${item.number} for ${inr(item.total_paise)}? This cannot be undone. Downloads will stop.`)) {
          void save({ action: "cancel", id: item.id, reason }, "Bill cancelled.");
        }
      }}>
        <label>Reason for cancellation (at least 3 characters)
          <input required name="reason" pattern=".*\S.+\S.*" minLength={3} maxLength={1000} />
        </label>
        <div><button className={styles.danger}>Confirm cancellation</button></div>
      </form>
    </details>
  );
}

export function RecordView({ item, manager, save, finalize, download }: {
  item: Detail; manager: boolean; save: Save; finalize: () => void; download: (paper: Paper) => void;
}) {
  const [editing, setEditing] = useState(false);
  const isBill = "cancel_reason" in item;
  const collection = isBill ? "bills" : "estimates";
  const draft = item.status === "draft";
  const title = isBill ? "Bill" : "Estimate";
  const { id } = item;
  return (
    <>
      <section className={`${styles.panel} ${styles.stack}`}>
        <div className={styles.row}>
          <h2>{title}{item.number !== null && ` #${item.number}`}</h2>
          <span className={styles.badge}>{statusLabel[item.status]}</span>
        </div>
        <div className={styles.row}>
          <p><strong>{item.patient_name}</strong>{item.patient_phone && ` · ${item.patient_phone}`}</p>
          {isBill && draft && !editing && <button className="text-link" onClick={() => setEditing(true)}>Edit patient</button>}
        </div>
        {editing && <PatientForm item={item} collection={collection} save={save} close={() => setEditing(false)} />}
        {!isBill && <p>Reason: {item.reason}</p>}
        {isBill && item.replaces_bill_id && <p>Replacement bill · Check all charges against current rates.</p>}
        {isBill && item.cancel_reason && <p>Cancellation reason: {item.cancel_reason}</p>}
        {item.lines.length === 0 ? <p>No items yet. Add the first item below.</p> : (
          <ul className={styles.list}>
            {item.lines.map(line => (
              <li className={styles.charge} key={line.id}>
                <div>
                  <strong>{line.description}</strong>
                  <p>{line.kind && `${line.kind} · `}{line.quantity} × {inr(line.unit_price_paise)}</p>
                  {line.emergency_reason && <p>Emergency: {line.emergency_reason}</p>}
                </div>
                <strong>{inr(line.quantity * line.unit_price_paise)}</strong>
                {draft && <button className="text-link" disabled={editing} onClick={() => {
                  if (window.confirm(`Remove “${line.description}” from this draft?`)) {
                    void save({ action: "remove", collection, id, line_id: line.id }, "Item removed.");
                  }
                }}>Remove<span className="sr-only"> {line.description}</span></button>}
              </li>
            ))}
          </ul>
        )}
        <div className={`${styles.row} ${styles.total}`}><strong>Total</strong><strong>{inr(item.total_paise)}</strong></div>
        {draft && !editing && !!item.lines.length && (
          <div className={styles.row}>
            <p>Check the saved items. Issued documents cannot be edited.</p>
            <button className="button" onClick={() => {
              if (!window.confirm(`${isBill ? "Finalise bill" : "Issue estimate"} for ${item.patient_name} at ${inr(item.total_paise)}? The saved items will be locked.`)) return;
              if (isBill) finalize();
              else void save({ action: "issue", id, revision: item.revision }, "Estimate issued. Download it or record the signed decision.");
            }}>{isBill ? "Finalise bill" : "Issue estimate"}</button>
          </div>
        )}
        {!draft && item.status !== "cancelled" && (
          <div className={styles.buttons}>
            <button className="button" onClick={() => download("a4")}>Download A4 PDF</button>
            <button className="text-link" onClick={() => download("thermal")}>Download 80 mm PDF</button>
          </div>
        )}
        {manager && item.status === "cancelled" && (
          <div>
            <p>If rates have changed since an earlier replacement draft, reissuing restarts that draft without charges.</p>
            <button className="button" onClick={() => {
              if (window.confirm(`Reissue bill #${item.number} at current rates? If rates have changed, all charges on the existing replacement draft will be removed. This cannot be undone.`)) {
                void save({ action: "reissue", id }, "Replacement draft ready. Add charges and review before finalising.");
              }
            }}>Reissue at current rates</button>
          </div>
        )}
      </section>
      {draft && !editing && <ChargeForm item={item} save={save} />}
      {item.status === "issued" && <Decision item={item} save={save} />}
      {manager && item.status === "finalized" && <CancelBill item={item} save={save} />}
    </>
  );
}
