import i18n from "i18next";
import { initReactI18next } from "react-i18next";

/** Every language of EasyFIX. A new text needs an entry in te.js and in te-latn.js. */
export const LANGUAGES = [["en", "English"], ["te", "తెలుగు"], ["te-Latn", "Telugu (English Script)"]];
export const language = (code) => (LANGUAGES.some(([x]) => x === code) ? code : "en");

// A text without an entry of its own may be a sentence from the server.
const fromServer = { type: "postProcessor", name: "server", process: (value, key, _, { language: code }) => (value === key[0] && code?.startsWith("te") ? sentence(value, code) : value) };

// English is written in the pages themselves. The other languages arrive when somebody uses them.
const files = { te: () => import("./te"), "te-Latn": () => import("./te-latn") };
const fetched = { type: "backend", read: (code, _, done) => (files[code] ? files[code]().then((m) => done(null, m.default), (e) => done(e, null)) : done(null, {})) };

// The first page waits for its language, so it never appears in English first.
await i18n.use(fetched).use(initReactI18next).use(fromServer).init({
  lng: language(localStorage.lang),
  fallbackLng: "en",
  load: "currentOnly",
  partialBundledLanguages: true,
  keySeparator: false,
  nsSeparator: false,
  interpolation: { escapeValue: false }, // React escapes texts itself
  postProcess: ["server"],
  resources: {
    en: { translation: { Coverage: "Service Locations", "{{count}} services_one": "{{count}} service" } },
  },
});

// Sentences the server writes with names or dates in them. Their places are called {{a}}, {{b}} and {{c}} in the texts.
const patterns = {};
function sentence(text, code) {
  const known = (k) => i18n.getResource(code, "translation", k);
  const bare = text.replace(/\.$/, "");
  const end = (s) => s.replace(/\.$/, "") + (bare === text ? "" : ".");
  const exact = known(bare) || known(bare + ".");
  if (exact) return end(exact);
  patterns[code] ??= Object.keys(i18n.getResourceBundle(code, "translation") || {})
    .filter((k) => k.includes("{{a}}"))
    .sort((x, y) => y.length - x.length)
    .map((k) => [k, new RegExp("^" + k.replace(/\.$/, "").replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/{{\w}}/g, "(.+?)") + "$")]);
  for (const [k, pattern] of patterns[code]) {
    const found = bare.match(pattern);
    if (found) return end(known(k).replace(/{{(\w)}}/g, (_, x) => sentence(found[x.charCodeAt(0) - 96], code)));
  }
  // "Fan Repair, Madhapur": the service has a name in this language, the place keeps its own.
  const [first, ...rest] = text.split(", ");
  return rest.length && known(first) ? [known(first), ...rest].join(", ") : text;
}

document.documentElement.lang = i18n.language;
i18n.on("languageChanged", (code) => { document.documentElement.lang = code; });

/** The name (or another text) of a catalog record. Telugu is kept with the record; its form in English letters is in te-latn.js. */
export function said(x, field = "name") {
  const plain = x?.[field] || (field === "name" && x?._id) || "";
  if (i18n.language === "te") return x?.[field === "name" ? "te" : "teDescription"] || (plain && i18n.t(plain, { postProcess: [] }));
  return i18n.language === "te-Latn" && plain ? i18n.t(plain, { postProcess: [] }) : plain;
}
/** Professions or skills in one line. */
export const listed = (names) => (names || []).map((name) => said({ name })).join(", ");
