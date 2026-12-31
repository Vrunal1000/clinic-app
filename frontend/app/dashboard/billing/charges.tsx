import { useCallback, useState } from "react";
import { eligible, inr, paise, rupees, type Change, type Detail, type Rate } from "./contract";
import { Pages } from "./pages";
import type { Save } from "./record";
import { useBilling } from "./service";
import styles from "./billing.module.css";

type Line = Detail["lines"][number];
type Kind = "tariff" | "additional" | "emergency" | "estimate";

function ConsentPicker({ item, choose }: { item: Detail; choose: (line?: Line) => void }) {
  const { list, record } = useBilling();
  const loadEstimates = useCallback((cursor?: string) => list("estimates", cursor), [list]);
  const [estimate, setEstimate] = useState<Detail>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function select(id: string) {
    setLoading(true);
    setError("");
    setEstimate(undefined);
    choose();
    try {
      const selected = await record({ action: "open", collection: "estimates", id });
      if (!eligible(item, selected)) throw new Error();
      setEstimate(selected);
    } catch {
      setError("Couldn’t verify consent. Select the estimate again or check the patient details.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <p>Only consented estimates with the same patient name and phone are shown. Check the estimate number before adding a charge.</p>
      <Pages load={loadEstimates} label="estimates">{items => {
        const matches = items.filter(entry => eligible(item, entry));
        return matches.length ? (
          <label>Consented estimate
            <select required disabled={loading} value={estimate?.id ?? ""} onChange={event => select(event.target.value)}>
              <option value="" disabled>Choose an estimate</option>
              {matches.map(entry => (
                <option key={entry.id} value={entry.id}>#{entry.number} · {entry.patient_name} · {inr(entry.total_paise)}</option>
              ))}
            </select>
          </label>
        ) : <p>No matching consent in the loaded estimates.</p>;
      }}</Pages>
      {loading && <p role="status">Checking the estimate…</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {estimate && (
        <>
          {"reason" in estimate && <p>Reason: {estimate.reason}</p>}
          <label>Approved item
            <select required defaultValue="" onChange={event => choose(estimate.lines.find(line => line.id === event.target.value))}>
              <option disabled value="">Choose an item</option>
              {estimate.lines.map(line => (
                <option key={line.id} value={line.id}>{line.description} · {line.quantity} × {inr(line.unit_price_paise)}</option>
              ))}
            </select>
          </label>
        </>
      )}
    </>
  );
}

function RatePicker({ optional, choose }: { optional: boolean; choose: (rate?: Rate) => void }) {
  const { loadRates } = useBilling();
  return (
    <Pages load={loadRates} label="published rates">{items => (
      <>
        <label>Published service{optional && " (optional)"}
          <select required={!optional} defaultValue="" onChange={event => choose(items.find(rate => rate.id === event.target.value))}>
            <option value="" disabled={!optional}>{optional ? "Unlisted item" : "Choose a service"}</option>
            {items.map(rate => (
              <option key={rate.id} value={rate.id}>{rate.name_en} · {rate.code} · {inr(rate.standard_rate_paise)}</option>
            ))}
          </select>
        </label>
        {!items.length && <p>No published services. Ask a clinic manager to publish rates.</p>}
      </>
    )}</Pages>
  );
}

export function ChargeForm({ item, save }: { item: Detail; save: Save }) {
  const [kind, setKind] = useState<Kind>("reason" in item ? "estimate" : "tariff");
  const [revision, setRevision] = useState(0);
  return (
    <section className={`${styles.panel} ${styles.stack}`}>
      <h3>{kind === "estimate" ? "Add estimate item" : "Add charge"}</h3>
      {kind !== "estimate" && (
        <label>Charge type
          <select value={kind} onChange={event => setKind(event.target.value as Kind)}>
            <option value="tariff">Listed service</option>
            <option value="additional">Additional · consent required</option>
            <option value="emergency">Emergency · written reason required</option>
          </select>
        </label>
      )}
      <LineEditor key={`${kind}-${revision}`} kind={kind} item={item} save={save} reset={() => setRevision(n => n + 1)} />
    </section>
  );
}

function LineEditor({ kind, item, save, reset }: { kind: Kind; item: Detail; save: Save; reset: () => void }) {
  const [rate, setRate] = useState<Rate>();
  const [approved, setApproved] = useState<Line>();
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [quantity, setQuantity] = useState("1");
  const amount = paise(price);
  const cap = rate?.standard_rate_paise ?? approved?.unit_price_paise ?? 10000000000;
  const max = approved ? approved.quantity - item.lines.reduce((sum, line) =>
    sum + (line.estimate_line_id === approved.id ? line.quantity : 0), 0) : 10000;
  const invalid = amount === null || amount > cap || !/^[1-9]\d*$/.test(quantity) || Number(quantity) > max ||
    (kind === "tariff" && !rate) || (kind === "additional" && !approved);

  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (invalid || amount === null) return;
    const fields = { id: item.id, quantity: Number(quantity), unit_price_paise: amount };
    let cmd: Change;
    if (kind === "estimate") {
      cmd = { ...fields, action: "estimateLine", tariff_item_id: rate?.id, description };
    } else if (kind === "emergency") {
      const emergency_reason = String(new FormData(event.currentTarget).get("reason"));
      cmd = { ...fields, action: "billLine", kind, description, emergency_reason };
    } else if (kind === "tariff" && rate) {
      cmd = { ...fields, action: "billLine", kind, tariff_item_id: rate.id };
    } else if (kind === "additional" && approved) {
      cmd = { ...fields, action: "billLine", kind, estimate_line_id: approved.id };
    } else return;
    if (await save(cmd, "Item added to draft.")) reset();
  }

  return (
    <form className={styles.stack} autoComplete="off" method="post" onSubmit={submit}>
      {(kind === "tariff" || kind === "estimate") && (
        <RatePicker optional={kind === "estimate"} choose={entry => {
          setRate(entry);
          setPrice(entry ? rupees(entry.standard_rate_paise) : "");
          setDescription(entry?.name_en ?? "");
        }} />
      )}
      {kind === "additional" && (
        <ConsentPicker item={item} choose={entry => {
          setApproved(entry);
          setPrice(entry ? rupees(entry.unit_price_paise) : "");
        }} />
      )}
      {(kind === "emergency" || kind === "estimate") && (
        <>
          <label>Description<input required pattern=".*\S.*" maxLength={200} value={description}
            onChange={event => setDescription(event.target.value)} /></label>
          <p>Listed services are capped at the published rate, including names in other languages.</p>
        </>
      )}
      {kind === "emergency" && (
        <label>Emergency reason (printed on bill)<input name="reason" required pattern=".*\S.*" maxLength={1000} /></label>
      )}
      <div className={styles.grid}>
        <label>Quantity
          <input required inputMode="numeric" value={quantity} maxLength={5} onChange={event => setQuantity(event.target.value)} />
        </label>
        <label>Unit price (₹)
          <input required inputMode="decimal" value={price} placeholder="0.00" maxLength={12} onChange={event => setPrice(event.target.value)} />
        </label>
      </div>
      <div aria-live="polite">
        {approved && <p>Up to {max} more on this draft. Earlier bills may reduce this limit.</p>}
        {(approved || rate) && <p>Maximum unit price: {inr(cap)}</p>}
        {(!/^[1-9]\d*$/.test(quantity) || Number(quantity) > max) &&
          <p className={styles.error}>{max ? `Enter a whole quantity from 1 to ${max}.` : "Already fully allocated. Choose another item."}</p>}
        {price && amount === null && <p className={styles.error}>Enter rupees with up to two decimal places.</p>}
        {amount !== null && amount > cap && <p className={styles.error}>Reduce the price to {inr(cap)} or less.</p>}
        {!invalid && amount !== null && <strong>Item total: {inr(Number(quantity) * amount)}</strong>}
      </div>
      <div className={styles.buttons}>
        <button className="button" disabled={invalid}>Add item</button>
        <button type="button" className="text-link" onClick={reset}>Clear item</button>
      </div>
    </form>
  );
}
