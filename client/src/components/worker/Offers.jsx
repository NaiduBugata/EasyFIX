// New requests for the Worker: the clock they end by, the cards that answer them in place, and the call to confirm a coming visit.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarClock, Clock, IndianRupee, MapPin, Route, Zap } from "lucide-react";
import { jobTitle } from "../catalogPrice";
import { shortRef, when } from "../admin/ui";
import { send } from "../../services/app";

/** The requests that can still be answered. They end by the server's clock, whatever the clock of this device says. */
export function useOffers(offers, time) {
  const [now, setNow] = useState(() => Date.now());
  const ahead = useRef(0);
  const seen = useRef(null);
  if (seen.current !== time) {
    seen.current = time;
    ahead.current = time * 1000 - Date.now();
  }
  useEffect(() => {
    if (!offers.length) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [offers.length > 0]);
  const left = (o) => Math.max(0, o.until - (now + ahead.current) / 1000);
  return { live: offers.filter((o) => left(o) > 0), left };
}

/** Time left to answer, as a number and a line that runs out. */
export function OfferTime({ o, left }) {
  const { t } = useTranslation();
  const secs = Math.ceil(left);
  const all = o.seconds || 30;
  return (
    <div className="ef-offer-time" data-soon={secs <= 10 || undefined}>
      <span>{t("Time left to answer")}</span>
      <strong role="timer">{secs >= 60 ? Math.floor(secs / 60) + ":" + String(secs % 60).padStart(2, "0") : t("{{n}} sec", { n: secs })}</strong>
      <progress max={all} value={Math.min(all, left)} aria-hidden="true" />
    </div>
  );
}

export function OfferButtons({ o, onAccepted }) {
  const { t } = useTranslation();
  const [answering, setAnswering] = useState("");
  const answer = async (action) => {
    setAnswering(action);
    const ok = await send("job/" + o.job, { action });
    setAnswering("");
    if (ok && action === "Accept") onAccepted?.(o.job);
  };
  return (
    <div className="ef-offer-actions">
      <button type="button" className="ef-btn ef-btn-danger-outline" disabled={Boolean(answering)} onClick={() => answer("Decline")}>{t(answering === "Decline" ? "Working…" : "Decline")}</button>
      <button type="button" className="ef-btn ef-btn-accept" disabled={Boolean(answering)} onClick={() => answer("Accept")}>{t(answering === "Accept" ? "Working…" : "Accept Request")}</button>
    </div>
  );
}

/** Every open request as a card with its own countdown and answer. */
export function OfferCards({ offers, left, onAccepted }) {
  const { t } = useTranslation();
  return (
    <ul className="wk-offers" aria-label={t("Incoming Requests")}>
      {offers.map((o) => {
        const scheduled = o.bookingType === "Scheduled";
        const Icon = scheduled ? CalendarClock : Zap;
        return (
          <li key={o._id}>
            <div className="wk-offer-head"><b>{jobTitle(o)}</b><span><Icon size={14} aria-hidden="true" /> {t(scheduled ? "Scheduled" : "Immediate")}</span></div>
            <ul className="wk-facts">
              <li><MapPin size={14} aria-hidden="true" /> {o.area}</li>
              <li><IndianRupee size={14} aria-hidden="true" /> {t("Visit fee")}: ₹{o.fee}</li>
              {o.km != null && <li><Route size={14} aria-hidden="true" /> {t("About {{n}} km", { n: o.km })}</li>}
              {o.km != null && !scheduled && o.minutes > 0 && <li><Clock size={14} aria-hidden="true" /> {t("About {{n}} min", { n: o.minutes })}</li>}
              {scheduled && o.scheduled > 0 && <li><CalendarClock size={14} aria-hidden="true" /> {when(o.scheduled)}</li>}
            </ul>
            <OfferTime o={o} left={left(o)} />
            <OfferButtons o={o} onAccepted={onAccepted} />
          </li>
        );
      })}
    </ul>
  );
}

/** Scheduled bookings that ask the Worker to confirm an hour before the visit. */
export const availabilityCalls = (d) =>
  d.user.role === "worker" ? d.jobs.filter((j) => j.status === "Confirmed" && j.availability?.state === "requested") : [];

export function AvailabilityCall({ j }) {
  const { t } = useTranslation();
  const [cancelling, setCancelling] = useState(false);
  return (
    <article role="alert" className="ef-offer-card" aria-label={t("Confirm your availability")}>
      <h2>{jobTitle(j)}, {when(j.scheduled)}</h2>
      <p>{t("Your scheduled service starts within an hour. Please confirm your availability.")}</p>
      <small>{t("Booking ID")}: {shortRef(j._id)}, {j.area}</small>
      {!cancelling ? (
        <div className="ef-btn-row mt-2">
          <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" onClick={() => send("job/" + j._id, { action: "Confirm availability" })}>{t("Confirm Availability")}</button>
          <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setCancelling(true)}>{t("Cancel Booking")}</button>
        </div>
      ) : (
        <form className="space-y-2 mt-2" onSubmit={(e) => { e.preventDefault(); send("job/" + j._id, { action: "Worker cancel", text: e.currentTarget.elements.reason.value }); }}>
          <input name="reason" required minLength={4} maxLength={500} placeholder={t("Cancellation reason")} aria-label={t("Cancellation reason")} />
          <label className="ef-check"><input type="checkbox" required className="w-auto" />{t("I confirm I want to cancel this assignment")}</label>
          <div className="ef-btn-row">
            <button className="ef-btn ef-btn-danger-outline ef-btn-sm">{t("Confirm cancellation")}</button>
            <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" onClick={() => setCancelling(false)}>{t("Back")}</button>
          </div>
        </form>
      )}
    </article>
  );
}
