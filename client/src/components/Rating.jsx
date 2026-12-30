// Star ratings, the same in all four portals. The numbers always come from Customer reviews and nobody can edit them.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Star } from "lucide-react";
import { send, update } from "../services/app";
import { Dialog } from "./admin/ui";
import CatalogImage from "./CatalogImage";
import { client } from "../services/app";
import { jobTitle } from "./catalogPrice";

export const WORDS = ["", "Very Poor", "Poor", "Average", "Good", "Excellent"];
export const NOT_RATED = "New professional, not yet rated";
export const RATING_FILTERS = [["4", "4 stars and above"], ["3", "3 stars and above"], ["low", "Below 3 stars"], ["none", "Not yet rated"]];
export const ratingMatches = (w, f) => !f || (f === "none" ? w.rating == null : w.rating != null && (f === "low" ? w.rating < 3 : w.rating >= Number(f)));

/** Gold stars; a part of a star is filled for an average such as 4.6. */
export function Stars({ value, size = 15 }) {
  const { t } = useTranslation();
  const n = Math.max(0, Math.min(5, Number(value) || 0));
  const row = (fill) => [1, 2, 3, 4, 5].map((i) => <Star key={i} size={size} fill={fill} strokeWidth={1.6} aria-hidden="true" />);
  return (
    <span className="ef-stars" role="img" aria-label={t("{{n}} out of 5 stars", { n: Number.isInteger(n) ? n : n.toFixed(1) })}>
      <span className="ef-stars-off">{row("none")}</span>
      <span className="ef-stars-on" style={{ width: n * 20 + "%" }}>{row("currentColor")}</span>
    </span>
  );
}

/** "4.6/5" with one star for lists, or five stars where there is room. */
export function RatingLabel({ value, count, long }) {
  const { t } = useTranslation();
  if (value == null) return <span className="ef-unrated">{t(NOT_RATED)}</span>;
  return (
    <span className="ef-rating">
      {long ? <Stars value={value} /> : <Star size={14} fill="currentColor" aria-hidden="true" className="ef-gold" />}
      <b>{Number(value).toFixed(1)}/5</b>
      {count > 0 && <small>({count})</small>}
    </span>
  );
}

/** Average, number of reviews and how many gave each number of stars. */
export function RatingSummary({ reviews }) {
  const { t } = useTranslation();
  const rated = (reviews || []).filter((r) => r.rating >= 1);
  if (!rated.length) return <p className="ef-muted">{t(NOT_RATED)}</p>;
  const average = rated.reduce((n, r) => n + r.rating, 0) / rated.length;
  return (
    <div className="ef-rating-summary">
      <div>
        <strong>{average.toFixed(1)}<small>/5</small></strong>
        <Stars value={average} size={18} />
        <span className="ef-muted">{t("{{count}} reviews", { count: rated.length })}</span>
      </div>
      <ul aria-label={t("Rating distribution")}>
        {[5, 4, 3, 2, 1].map((n) => {
          const some = rated.filter((r) => r.rating === n).length;
          return (
            <li key={n}>
              <span>{n} <Star size={12} fill="currentColor" aria-hidden="true" className="ef-gold" /> <em>{t(WORDS[n])}</em></span>
              <progress max={rated.length} value={some} aria-label={t(WORDS[n])} />
              <b>{some}</b>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function StarPicker({ value, onChange }) {
  const { t } = useTranslation();
  const [over, setOver] = useState(0);
  const shown = over || value;
  return (
    <div className="ef-star-picker">
      <div role="radiogroup" aria-label={t("Your rating")} onMouseLeave={() => setOver(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} data-on={n <= shown || undefined} onMouseEnter={() => setOver(n)}>
            <input type="radio" name="rating" value={n} checked={value === n} onChange={() => onChange(n)} aria-label={n + " " + t(WORDS[n])} />
            <Star size={38} fill={n <= shown ? "currentColor" : "none"} strokeWidth={1.5} aria-hidden="true" />
          </label>
        ))}
      </div>
      <b aria-live="polite">{shown ? t(WORDS[shown]) : t("Tap a star to rate")}</b>
    </div>
  );
}

/** One rating for one completed booking. The server refuses a second one. */
export function RateDialog({ j, onClose }) {
  const { t } = useTranslation();
  const [rating, setRating] = useState(0);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = j.contact?.name || j.workerName;
  const image = (client.getQueryData(["catalog"])?.items || []).find((x) => x._id === j.serviceId)?.image;
  return (
    <Dialog open onClose={onClose} size="sm" title={t("Rate Your Professional")}>
      <form
        className="ef-rate"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!rating) return setError("Choose from 1 to 5 stars.");
          setBusy(true);
          setError("");
          const ok = await send("job/" + j._id, { action: "Review", rating, text }, undefined, (msg) => (setError(msg), update({ error: "" })));
          setBusy(false);
          if (ok) onClose();
        }}
      >
        <div className="ef-rate-who">
          {image && <CatalogImage id={image} />}
          <div className="ef-cell-main">
            <b>{name || t("Your professional")}</b>
            <span>{jobTitle(j)}</span>
          </div>
        </div>
        <StarPicker value={rating} onChange={(n) => (setRating(n), setError(""))} />
        <label className="ef-label">
          {t("Feedback (optional)")}
          <textarea name="text" rows={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("What went well, or what could be better?")} />
        </label>
        {error && <p className="ef-note" data-tone="danger" role="alert">{t(error)}</p>}
        <button className="ef-btn ef-btn-primary" disabled={busy}>{t(busy ? "Saving…" : "Submit Rating")}</button>
      </form>
    </Dialog>
  );
}

const ASKED = "easyfix.rated";
/** Asks once, soon after a service was completed. It can be closed; the booking keeps its own rating button. */
export function RatePrompt({ d }) {
  const [asked, setAsked] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(ASKED)) || [];
    } catch {
      return [];
    }
  });
  const recent = (j) => (d.timeline || []).some((x) => x.job === j._id && x.status === "Completed" && x.at > d.time - 7 * 86400);
  const j = (d.jobs || []).find((x) => x.status === "Completed" && !x.review && !asked.includes(x._id) && recent(x));
  if (!j) return null;
  return (
    <RateDialog
      key={j._id}
      j={j}
      onClose={() => {
        const next = [...asked, j._id].slice(-50);
        try {
          localStorage.setItem(ASKED, JSON.stringify(next));
        } catch {}
        setAsked(next);
      }}
    />
  );
}
