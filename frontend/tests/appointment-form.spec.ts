import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AppointmentForm } from "../app/site/[slug]/appointment-form";

it.each([
  ["en", "180 days", "Don’t enter symptoms"],
  ["mr", "१८० दिवस", "लक्षणे"],
  ["hi", "१८० दिनों", "लक्षण"],
] as const)("renders the %s consent, privacy guidance and a minimal POST form", (lang, duration, warning) => {
  const html = renderToStaticMarkup(createElement(AppointmentForm, {
    basePath: "/site/clinic", lang, whatsapp: "9876543210", phone: "9876543210",
  }));
  expect(html).toContain('method="post"');
  expect(html).toContain('action="/site/clinic/appointments"');
  expect(html).toContain(duration);
  expect(html).toContain(warning);
  expect(html).toContain('name="consent"');
  expect(html).not.toContain('checked=""');
  expect(html).not.toContain("wa.me");
  expect(html).not.toContain("textarea");
  expect(html).not.toContain("establishment_id");
});
