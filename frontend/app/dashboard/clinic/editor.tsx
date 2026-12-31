"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ProfileForm, Practitioners } from "./profile";
import { loadRegistration, Registration } from "./registration";
import { Tariffs } from "./tariffs";
import { list, loadDraft, problem, request, type Doctor, type Profile } from "./service";
import s from "./editor.module.css";

const sections = {
  profile: "Clinic profile", practitioners: "Practitioners", registration: "Registration", rates: "Tariffs",
};
type Section = keyof typeof sections;
const profile = () => request<Profile>("profile");
const practitioners = () => list<Doctor>("practitioners");

function Load<T>({ read, children }: { read: () => Promise<T>; children: (data: T) => ReactNode }) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    read().then(value => { if (active) setData(value); }, reason => { if (active) setError(problem(reason)); });
    return () => { active = false; };
  }, [read]);
  if (error) return <p role="alert">{error}</p>;
  return data ? children(data) : <p role="status">Loading…</p>;
}

export type Controls = {
  dirty: boolean;
  setDirty: (dirty: boolean) => void;
  run: (action: () => Promise<string>) => void;
};

export function Editor() {
  const [section, setSection] = useState<Section>("profile");
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const feedback = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (message || error) feedback.current?.focus();
  }, [message, error]);

  useEffect(() => {
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function open(next: Section, notice = "") {
    if (!notice && dirty && !window.confirm("Discard your unsaved changes?")) return;
    setSection(next);
    setDirty(false);
    setMessage(notice);
    setError("");
    setRefresh(value => value + 1);
  }

  async function run(action: () => Promise<string>) {
    setPending(true);
    setMessage("");
    setError("");
    try {
      open(section, await action());
    } catch (reason) {
      setError(problem(reason));
    } finally {
      setPending(false);
    }
  }

  const controls = {
    dirty, run,
    setDirty(value: boolean) {
      setMessage("");
      setError("");
      setDirty(value);
    },
  };
  return (
    <>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Website sections">
        {(Object.keys(sections) as Section[]).map(key => (
          <button key={key} aria-pressed={section === key} disabled={pending}
            onClick={() => { if (key !== section) open(key); }}>{sections[key]}</button>
        ))}
      </div>
      <section className={`${s.panel} grid gap-5`} aria-labelledby="section-heading">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="section-heading">{sections[section]}</h2>
          <button disabled={pending} onClick={() => open(section)}>Refresh</button>
        </div>
        <p className={s.note}>{section === "rates"
          ? "Save to the draft first. Patients see the new rates only after you publish the whole draft."
          : "On a published website, saved changes appear immediately. No tariff publication is needed."}</p>
        {message && <p role="status" ref={feedback} tabIndex={-1}>{message}</p>}
        <fieldset key={refresh} disabled={pending}>
          {section === "profile" && <Load read={profile}>{data => <ProfileForm saved={data} {...controls} />}</Load>}
          {section === "registration" && <Load read={loadRegistration}>{data => <Registration {...data} {...controls} />}</Load>}
          {section === "practitioners" && <Load read={practitioners}>{items => <Practitioners items={items} {...controls} />}</Load>}
          {section === "rates" && <Load read={loadDraft}>{draft => <Tariffs {...draft} {...controls} />}</Load>}
        </fieldset>
        {pending && <p role="status">Saving changes…</p>}
        {error && <p role="alert" ref={feedback} tabIndex={-1}>{error}</p>}
      </section>
    </>
  );
}
