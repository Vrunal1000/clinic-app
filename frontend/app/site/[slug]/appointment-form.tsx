"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Language } from "../../../lib/storefront";

const messages = {
  en: {
    heading: "Request an appointment or callback",
    intro: "The clinic will call to discuss your request. Don’t enter symptoms or medical details.",
    name: "Name", mobile: "Indian mobile number", type: "Request type",
    appointment: "Appointment", callback: "Callback",
    date: "Preferred date (optional)", time: "Preferred time (IST, optional)",
    consent: "I agree that this clinic may store my details for 180 days and call me about this request.",
    badName: "Enter your name using letters, spaces, periods, apostrophes or hyphens.",
    badMobile: "Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.",
    badDate: "Choose today or a later date.", badTime: "Choose a valid time in IST that hasn’t passed.",
    badConsent: "Please give consent so the clinic can contact you.",
    invalid: "Check the submitted fields and try again.",
    limited: "Too many requests. Please try again later.",
    unavailable: "This clinic is no longer accepting requests here.",
    failed: "We couldn’t confirm delivery. Please retry or call the clinic.",
    pending: "Sending…", submit: "Send request", retry: "Retry",
    success: "Request received. This is not a confirmed appointment.",
    chat: "Message on WhatsApp", message: "Hello, I submitted a request on your clinic website.",
    call: "Call the clinic", js: "Please enable JavaScript to send a request.",
  },
  mr: {
    heading: "भेटीसाठी किंवा फोनसाठी विनंती करा",
    intro: "विनंतीबाबत दवाखान्यातून फोन येईल. लक्षणे किंवा वैद्यकीय माहिती लिहू नका.",
    name: "नाव", mobile: "भारतीय मोबाइल क्रमांक", type: "विनंतीचा प्रकार",
    appointment: "भेट", callback: "फोन",
    date: "पसंतीची तारीख (ऐच्छिक)", time: "पसंतीची वेळ (भारतीय वेळ, ऐच्छिक)",
    consent: "माझी माहिती १८० दिवस जतन करण्यास आणि या विनंतीबाबत मला फोन करण्यास मी दवाखान्याला संमती देत आहे.",
    badName: "नावात फक्त अक्षरे, मोकळी जागा, पूर्णविराम, अवग्रह किंवा जोडचिन्ह वापरा.",
    badMobile: "६, ७, ८ किंवा ९ ने सुरू होणारा १० अंकी भारतीय मोबाइल क्रमांक लिहा.",
    badDate: "आजची किंवा त्यानंतरची तारीख निवडा.", badTime: "भारतीय वेळेनुसार येणारी योग्य वेळ निवडा.",
    badConsent: "दवाखान्याला तुमच्याशी संपर्क साधण्यासाठी संमती द्या.",
    invalid: "भरलेली माहिती तपासून पुन्हा प्रयत्न करा.",
    limited: "खूप विनंत्या आल्या आहेत. कृपया थोड्या वेळाने पुन्हा प्रयत्न करा.",
    unavailable: "या दवाखान्यासाठी येथे आता विनंत्या स्वीकारल्या जात नाहीत.",
    failed: "विनंती पोहोचल्याची खात्री झाली नाही. पुन्हा प्रयत्न करा किंवा दवाखान्याला फोन करा.",
    pending: "पाठवत आहोत…", submit: "विनंती पाठवा", retry: "पुन्हा प्रयत्न करा",
    success: "विनंती मिळाली. भेट अद्याप निश्चित झालेली नाही.",
    chat: "WhatsApp वर संदेश पाठवा", message: "नमस्कार, मी तुमच्या दवाखान्याच्या वेबसाइटवर विनंती पाठवली आहे.",
    call: "दवाखान्याला फोन करा", js: "विनंती पाठवण्यासाठी JavaScript सुरू करा.",
  },
  hi: {
    heading: "अपॉइंटमेंट या कॉल के लिए अनुरोध करें",
    intro: "अनुरोध के बारे में क्लिनिक से फ़ोन आएगा। लक्षण या मेडिकल जानकारी न लिखें।",
    name: "नाम", mobile: "भारतीय मोबाइल नंबर", type: "अनुरोध का प्रकार",
    appointment: "अपॉइंटमेंट", callback: "कॉल",
    date: "पसंदीदा तारीख (वैकल्पिक)", time: "पसंदीदा समय (भारतीय समय, वैकल्पिक)",
    consent: "मैं क्लिनिक को मेरी जानकारी १८० दिनों तक रखने और इस अनुरोध के बारे में मुझे फ़ोन करने की सहमति देता/देती हूँ।",
    badName: "नाम में केवल अक्षर, खाली जगह, बिंदु, अपॉस्ट्रॉफ़ी या हाइफ़न का उपयोग करें।",
    badMobile: "६, ७, ८ या ९ से शुरू होने वाला १० अंकों का भारतीय मोबाइल नंबर लिखें।",
    badDate: "आज की या बाद की तारीख चुनें।", badTime: "भारतीय समय के अनुसार ऐसा समय चुनें जो बीत न गया हो।",
    badConsent: "क्लिनिक को आपसे संपर्क करने की सहमति दें।",
    invalid: "भरी हुई जानकारी जाँचें और फिर से कोशिश करें।",
    limited: "बहुत ज़्यादा अनुरोध आए हैं। कृपया थोड़ी देर बाद फिर से कोशिश करें।",
    unavailable: "इस क्लिनिक के लिए यहाँ अब अनुरोध स्वीकार नहीं किए जा रहे हैं।",
    failed: "अनुरोध पहुँचने की पुष्टि नहीं हुई। फिर से कोशिश करें या क्लिनिक को फ़ोन करें।",
    pending: "भेज रहे हैं…", submit: "अनुरोध भेजें", retry: "फिर से कोशिश करें",
    success: "अनुरोध मिल गया। अपॉइंटमेंट की अभी पुष्टि नहीं हुई है।",
    chat: "WhatsApp पर संदेश भेजें", message: "नमस्ते, मैंने आपके क्लिनिक की वेबसाइट पर अनुरोध भेजा है।",
    call: "क्लिनिक को फ़ोन करें", js: "अनुरोध भेजने के लिए JavaScript चालू करें।",
  },
};

type Props = { lang: Language; basePath: string; whatsapp: string; phone: string };
type Problem = "badName" | "badMobile" | "badDate" | "badTime" | "badConsent" | "invalid"
  | "failed" | "limited" | "unavailable";
const field = "mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-500 bg-white px-3 py-2 text-base text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700";
const link = "inline-flex min-h-11 items-center font-semibold text-teal-800 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2";

function mobile(value: string) {
  const digits = value.replace(/[ -]/g, "").replace(/[०-९]/g, ch => String(ch.charCodeAt(0) - 0x966));
  return /^(?:\+?91|0)?([6-9]\d{9})$/.exec(digits)?.[1];
}

function retryKey() {
  // Local alias previews may run over HTTP, where randomUUID isn't available.
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (n, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + n.toString(16).padStart(2, "0")).join("");
}

export function AppointmentForm({ lang, basePath, whatsapp, phone }: Props) {
  const t = messages[lang];
  const [problem, setProblem] = useState<Problem>();
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const last = useRef<{ body: string; key: string } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const draftKey = `appointment-draft:${basePath || "/"}`;
  const endpoint = `${basePath}/appointments`;
  const chat = mobile(whatsapp);
  const call = phone && <a className={link} href={`tel:${phone}`}>{t.call}</a>;

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    try {
      const draft = JSON.parse(sessionStorage.getItem(draftKey) || "null") as Record<string, string> | null;
      if (!draft) return;
      for (const [name, value] of Object.entries(draft)) {
        const field = form.elements.namedItem(name);
        if (field instanceof HTMLInputElement && field.type === "checkbox") field.checked = value === "on";
        else if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement) field.value = value;
      }
    } catch { /* ignore bad drafts */ }
  }, [draftKey]);

  function remember(form: HTMLFormElement) {
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(Object.fromEntries(new FormData(form).entries())));
    } catch { /* private mode */ }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || saved) return;
    const form = event.currentTarget;
    remember(form);
    const data = new FormData(form);
    const name = String(data.get("name")).trim().normalize();
    const number = mobile(String(data.get("mobile")));
    const date = data.get("preferred_date") || null;
    const time = data.get("preferred_time") || null;
    function invalid(field: string, error: Problem) {
      setProblem(error);
      const input = form.elements.namedItem(field);
      if (input instanceof HTMLElement) input.focus();
    }
    if (!/\p{L}/u.test(name) || !/^[\p{L}\p{M} .’'\u200c\u200d-]+$/u.test(name)) return invalid("name", "badName");
    if (!number) return invalid("mobile", "badMobile");
    const now = new Date();
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(now);
    if (form.preferred_date.validity.badInput || (date && String(date) < today)) return invalid("preferred_date", "badDate");
    if (form.preferred_time.validity.badInput || (date && time && Date.parse(`${date}T${time}:00+05:30`) <= now.getTime())) {
      return invalid("preferred_time", "badTime");
    }
    if (!data.has("consent")) return invalid("consent", "badConsent");
    const body = JSON.stringify({
      name, mobile: number, request_type: data.get("request_type"),
      preferred_date: date, preferred_time: time, consent: true,
    });
    setProblem(undefined);
    setPending(true);
    try {
      if (last.current?.body !== body) last.current = { body, key: retryKey() };
      const result = await fetch(endpoint, {
        method: "POST", body, credentials: "omit", redirect: "error", cache: "no-store",
        headers: { "Content-Type": "application/json", "Idempotency-Key": last.current.key },
        signal: AbortSignal.timeout(12_000),
      });
      if (result.status === 204) {
        last.current = null;
        try { sessionStorage.removeItem(draftKey); } catch { /* private mode */ }
        setSaved(true);
      } else if (result.status === 429) setProblem("limited");
      else if (result.status === 422) setProblem("invalid");
      else if (result.status === 404) setProblem("unavailable");
      else setProblem("failed");
    } catch {
      setProblem("failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <section id="appointments" aria-labelledby="appointments-heading" className="my-10 min-w-0 scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-4 text-base text-slate-900 sm:p-6">
      <h2 id="appointments-heading" className="mb-3 text-2xl font-semibold">{t.heading}</h2>
      <div role="status" aria-atomic="true" className="font-semibold text-teal-900">
        {saved ? t.success : pending ? t.pending : null}
      </div>
      {saved ? (
        chat && <a className={link} href={`https://wa.me/91${chat}?text=${encodeURIComponent(t.message)}`} rel="noreferrer" target="_blank">{t.chat}</a>
      ) : (
        <form ref={formRef} method="post" action={endpoint} onSubmit={submit} onInput={(event) => remember(event.currentTarget)} noValidate>
          <p className="mb-4 text-slate-700">{t.intro}</p>
          <noscript>{t.js} {call}</noscript>
          <fieldset disabled={pending} className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            <label>{t.name}
              <input className={field} name="name" autoComplete="name" maxLength={100} required aria-invalid={problem === "badName"} />
            </label>
            <label>{t.mobile}
              <input className={field} type="tel" name="mobile" autoComplete="tel" maxLength={24} required aria-invalid={problem === "badMobile"} />
            </label>
            <label className="sm:col-span-2">{t.type}
              <select className={field} name="request_type" required>
                <option value="appointment">{t.appointment}</option>
                <option value="callback">{t.callback}</option>
              </select>
            </label>
            <label className="min-w-0">{t.date}
              <input className={field} type="date" name="preferred_date" aria-invalid={problem === "badDate"} />
            </label>
            <label className="min-w-0">{t.time}
              <input className={field} type="time" name="preferred_time" aria-invalid={problem === "badTime"} />
            </label>
            <label className="flex min-h-11 items-start gap-3 sm:col-span-2">
              <input className="mt-1 size-5 shrink-0 accent-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2"
                type="checkbox" name="consent" required aria-invalid={problem === "badConsent"} />
              {t.consent}
            </label>
          </fieldset>
          {problem && <p role="alert" className="my-2 font-semibold text-red-800">{t[problem]}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-4">
            <button type="submit" disabled={pending} className="min-h-11 rounded-lg bg-teal-800 px-5 py-2 font-semibold text-white hover:bg-teal-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-800 disabled:opacity-75">
              {pending ? t.pending : problem === "failed" ? t.retry : t.submit}
            </button>
            {problem && call}
          </div>
        </form>
      )}
    </section>
  );
}
