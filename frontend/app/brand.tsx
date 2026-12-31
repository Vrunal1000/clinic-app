import { copy } from "../lib/copy";
import type { Language } from "../lib/storefront";

export function Brand({ lang = "en" }: { lang?: Language }) {
  return (
    <span className="brand">
      <svg viewBox="0 0 44 44" width="42" height="42" fill="currentColor" aria-hidden="true">
        <path d="M21 38C9 38 2 29 2 15c9 0 17 6 19 15ZM23 38c12 0 19-9 19-23-9 0-17 6-19 15Z" />
        <path fill="#d26833" d="M22 2C11 13 13 18 22 26c9-8 11-13 0-24Z" />
        <path d="M22 10v9m-4.5-4.5h9" stroke="#fff" strokeWidth="2.6" />
      </svg>
      {copy[lang].brand}
    </span>
  );
}

// An original block-print landscape. Pure SVG keeps the hero available offline.
export function ClinicArt() {
  return (
    <svg aria-hidden="true" className="clinic-art" viewBox="0 0 480 340" fill="none">
      <defs>
        <clipPath id="arch">
          <path d="M51 340V194a180 180 0 0 1 360 0v146Z" />
        </clipPath>
        <pattern id="jaali" width="12" height="12" patternUnits="userSpaceOnUse">
          <path d="m6 1 5 5-5 5-5-5Z" fill="#ad6439" />
        </pattern>
        <g id="window">
          <path d="M0 44V12a12 12 0 1 1 24 0v32Z" fill="#205653" />
          <path d="M12 1v43M0 16h24" stroke="#f7d799" strokeWidth="2" />
          <path d="M-3 44h30" stroke="#bf713e" strokeWidth="4" />
        </g>
        <g id="tree">
          <path d="M0 0C-48-6-30-77 0-112 33-65 37-5 0 0Z" fill="#387663" />
          <path d="M0 22v-107m0 59-17-22M0-44l13-21M0-60l-9-13" stroke="#f0ca85" strokeWidth="2" />
        </g>
        <g id="leaf">
          <path d="M0 0Q-28-37-2-85 25-32 0 0" fill="#59947a" />
          <path d="M0 0-2-67" stroke="#b2cea4" strokeWidth="1.5" />
        </g>
      </defs>
      <path d="M38 340V194a193 193 0 0 1 386 0v146" stroke="#ebc484" strokeDasharray="2 6" strokeWidth="2" />
      <path d="M45 340V194a186 186 0 0 1 372 0v146" stroke="#ebc484" />
      <g clipPath="url(#arch)">
        <path fill="#f9deb0" d="M0 0h460v340H0z" />
        <circle cx="271" cy="102" r="64" fill="#eb8952" />
        <path d="M70 130h87m-26-9h48m142-22h82m-106 10h69" stroke="#fff0c7" strokeWidth="4" strokeLinecap="round" />
        <path d="M141 70q9-2 15 5 4-11 15-12m-1 26q7-2 11 3 3-7 12-8" stroke="#2e665a" strokeWidth="2" />
        <path d="M0 197q77-99 168-44t159-7 104-11v230H0" fill="#95b69a" />
        <path d="M0 177q75-49 189 20t245-42v202H0" fill="#568d7b" />
        <use href="#tree" transform="translate(85 263) scale(1.25)" />
        <use href="#tree" transform="translate(379 260) scale(1.34)" />
        <path fill="#e1a062" d="M97 178h268v151H97z" />
        <path fill="#fce8b9" d="M97 187h268v125H97z" />
        <path fill="#cd6840" d="M91 175h280v8H91z" />
        <path fill="url(#jaali)" d="M108 193h65v19h-65zm181 0h65v19h-65z" />
        {[112, 147, 291, 326].map((x) => <use key={x} href="#window" x={x} y="231" />)}
        <path fill="#ecba79" d="M181 151h100v163H181z" />
        <path fill="#fff0c8" d="M191 157v-3c0-51 80-51 80 0v157h-80z" />
        <path d="M178 157h10a43 43 0 0 1 86 0h10" stroke="#b95b34" strokeWidth="7" />
        <path d="M231 132v39m-19.5-19.5h39" stroke="#14605c" strokeWidth="12" />
        <path d="M199 311v-78a32 32 0 0 1 64 0v78Z" fill="#184846" />
        <path d="M209 311v-73a22 22 0 0 1 44 0v73Z" fill="#337971" />
        <path d="M231 216v96m-22-72h44" stroke="#e2b46b" strokeWidth="3" />
        <path d="M172 186h118" stroke="#cf7145" strokeWidth="9" />
        <path d="M186 315h90m-98 9h106m-116 9h126" stroke="#f7ddae" strokeWidth="8" />
      </g>
      <path d="M16 340q9-61 55-49 30-43 61 1 29-9 55 48Zm436 0q-10-56-53-46-22-56-68-3-31-1-56 49Z" fill="#27695b" />
      {[false, true].map((right) => (
        <g key={String(right)} transform={`translate(${right ? 393 : 68} 346) scale(${right ? -1 : 1} 1)`}>
          {[-51, -26, 5, 39, 66].map((angle, i) => (
            <use key={angle} href="#leaf" transform={`rotate(${angle}) scale(${i % 2 ? 1.35 : 0.95})`} />
          ))}
          <path d="M65-5c-15-51 19-64 33-37 24-6 41 18 48 42Z" fill="#123f3e" />
          <g fill="#ec9a57"><circle cx="67" cy="-34" r="6" /><circle cx="84" cy="-29" r="4" /><circle cx="75" cy="-17" r="5" /></g>
        </g>
      ))}
    </svg>
  );
}
