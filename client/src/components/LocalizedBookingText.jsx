// Language-aware booking description and instruction viewer for Worker, Agent, and Admin portals.
// Always preserves original text, caches translations, shows View Original toggle, and handles failures gracefully.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Languages } from "lucide-react";
import { language as normalizeLang } from "../locales";
import { api } from "../services/api";
import { LANG_NAMES } from "../services/speech";

const inFlight = new Map();

/** Pick the right display string for cards and summary tables in Worker/Agent/Admin portals. */
export function pickLocalizedText(j, lang, field = "text", cache = null) {
  if (!j) return "";
  const original = String(j[field] || "");
  if (!original) return "";
  const target = normalizeLang(lang);
  const srcMap = cache?.[field === "instructions" ? "instructionsTranslations" : "textTranslations"] || j[field === "instructions" ? "instructionsTranslations" : "textTranslations"];
  const translated = srcMap?.[target];
  return (translated && translated.trim()) || original;
}

export default function LocalizedBookingText({ j, field = "text" }) {
  const { t, i18n } = useTranslation();
  const [showOriginal, setShowOriginal] = useState(false);
  const [fetched, setFetched] = useState(null);

  const target = normalizeLang(i18n.language);
  const isInst = field === "instructions";
  const original = String((isInst ? j?.instructions : j?.text) || "");

  const sourceLang = fetched?.[isInst ? "instructionsLang" : "textLang"] ?? (isInst ? j?.instructionsLang : j?.textLang) ?? "";
  const translations = fetched?.[isInst ? "instructionsTranslations" : "textTranslations"] ?? (isInst ? j?.instructionsTranslations : j?.textTranslations) ?? null;
  const status = fetched?.[isInst ? "instructionsTranslationStatus" : "textTranslationStatus"] ?? (isInst ? j?.instructionsTranslationStatus : j?.textTranslationStatus) ?? "";

  useEffect(() => {
    if (!j?._id || !original.trim()) return;
    const hasTarget = Boolean(translations?.[target]?.trim());
    if (hasTarget || status === "completed") return;
    // Only auto-localize once per booking if missing (e.g. legacy bookings) or previously unavailable.
    const cacheKey = `${j._id}:${status || "legacy"}`;
    let promise = inFlight.get(cacheKey);
    if (!promise) {
      promise = api.post(`/bookings/${j._id}/localize`, {}).catch(() => null);
      inFlight.set(cacheKey, promise);
    }
    let live = true;
    promise.then((res) => {
      if (live && res) setFetched(res);
    });
    return () => {
      live = false;
    };
  }, [j?._id, original, target, status, Boolean(translations?.[target])]);

  if (!original) return <span>—</span>;

  const translated = translations?.[target]?.trim() || "";
  const differs = Boolean(translated && translated !== original);
  const unavailable = !translated && sourceLang && sourceLang !== target && (status === "unavailable" || status === "partial");
  const shown = translated || original;
  const sourceLabel = LANG_NAMES[sourceLang] || "";

  return (
    <div className="ef-loc-txt">
      <p className="ef-loc-txt-main">{shown}</p>
      {(differs || unavailable) && (
        <div className="ef-loc-txt-meta">
          {differs && (
            <span className="ef-loc-txt-badge">
              <Languages size={12} aria-hidden="true" />
              {target === "te-Latn"
                ? t("Transliterated")
                : sourceLabel
                  ? t("Translated from {{lang}}", { lang: t(sourceLabel) })
                  : t("Translated")}
            </span>
          )}
          {unavailable && (
            <span className="ef-loc-txt-warn">
              {t("Translation unavailable — showing original")}
            </span>
          )}
          {differs && (
            <button
              type="button"
              className="ef-link ef-loc-orig-btn"
              onClick={() => setShowOriginal((v) => !v)}
            >
              {t(showOriginal ? "Hide original" : "View Original")}
            </button>
          )}
        </div>
      )}
      {showOriginal && differs && (
        <div className="ef-loc-txt-orig">
          <small className="ef-muted">
            {t("Original")}{sourceLabel ? ` (${t(sourceLabel)})` : ""}:
          </small>{" "}
          <span>{original}</span>
        </div>
      )}
    </div>
  );
}
