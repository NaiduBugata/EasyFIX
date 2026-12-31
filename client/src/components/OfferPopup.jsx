// A new service request, shown over whatever page the Worker is on until it is answered, taken or expires.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { said } from "../locales";
import { BellRing, CalendarClock, Clock, IndianRupee, MapPin, Route, X, Zap } from "lucide-react";
import CatalogImage from "./CatalogImage";
import { jobTitle } from "./catalogPrice";
import { when } from "./admin/ui";
import { OfferButtons, OfferTime, useOffers } from "./worker/Offers";
import { pickLocalizedText } from "./LocalizedBookingText";

export default function OfferPopup({ offers, time, catalog, onAccepted }) {
  const { t, i18n } = useTranslation();
  const { live, left } = useOffers(offers, time);
  // A request put aside stays on Overview and Jobs with its countdown. The next one opens this window again.
  const [aside, setAside] = useState([]);
  const waiting = live.filter((x) => !aside.includes(x._id));
  const o = waiting[0];
  const box = useRef(null);
  useEffect(() => {
    if (!o) return;
    const back = document.activeElement;
    // The window takes the focus, not a button, so that a key pressed at that moment answers nothing.
    box.current?.focus();
    return () => document.contains(back) && back?.focus?.();
  }, [o?._id]);
  if (!o) return null;
  const item = (catalog?.items || []).find((x) => x._id === o.serviceId);
  const group = (catalog?.services || []).find((x) => x._id === (item?.category || o.service));
  const title = said(item || { name: jobTitle(o) });
  const category = said(group || { name: o.service });
  const scheduled = o.bookingType === "Scheduled";
  return createPortal(
    <div className="admin-portal-layer ef-offer-layer">
      <div className="ef-backdrop" />
      <section
        ref={box}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-label={t("New Service Request")}
        className="ef-offer"
        onKeyDown={(e) => {
          if (e.key !== "Tab") return;
          const all = [...box.current.querySelectorAll("button:not([disabled])")];
          const at = all.indexOf(document.activeElement);
          e.preventDefault();
          all[(at + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
        }}
      >
        <div className="ef-offer-head">
          <span className="ef-offer-ring" aria-hidden="true"><BellRing size={20} /></span>
          <h2>{t("New Service Request")}</h2>
          {waiting.length > 1 && <span>{t("{{n}} more waiting", { n: waiting.length - 1 })}</span>}
          <button type="button" className="ef-icon-btn" aria-label={t("Answer later")} title={t("Answer later")} onClick={() => setAside([...aside, o._id])}><X size={18} aria-hidden="true" /></button>
        </div>
        <OfferTime o={o} left={left(o)} />
        <div className="ef-offer-body">
          <div className="ef-offer-what">
            <CatalogImage id={item?.image} />
            <div className="min-w-0">
              <b>{title}</b>
              {category !== title && <span>{category}</span>}
              <em data-type={scheduled ? "scheduled" : undefined}>
                {scheduled ? <CalendarClock size={14} aria-hidden="true" /> : <Zap size={14} aria-hidden="true" />} {t(scheduled ? "Scheduled" : "Immediate")}
              </em>
            </div>
          </div>
          {o.replacement && <p className="ef-note" data-tone="info">{t("Another professional could not come. A replacement is needed.")}</p>}
          <dl>
            <div><dt><MapPin size={15} aria-hidden="true" /> {t("Locality")}</dt><dd>{o.area}</dd></div>
            <div><dt><IndianRupee size={15} aria-hidden="true" /> {t("Visit fee")}</dt><dd>₹{o.fee}</dd></div>
            {o.km != null && <div><dt><Route size={15} aria-hidden="true" /> {t("Distance")}</dt><dd>{t("About {{n}} km", { n: o.km })}<small>{t("Straight line, the road is longer")}</small></dd></div>}
            {o.km != null && !scheduled && o.minutes > 0 && <div><dt><Clock size={15} aria-hidden="true" /> {t("Travel time")}</dt><dd>{t("About {{n}} min", { n: o.minutes })}<small>{t("Estimate")}</small></dd></div>}
            {scheduled && o.scheduled > 0 && <div><dt><CalendarClock size={15} aria-hidden="true" /> {t("Visit time")}</dt><dd>{when(o.scheduled)}</dd></div>}
          </dl>
          {o.problem && o.problem !== title && <p className="ef-offer-problem">{o.problem}</p>}
          {o.text && <p className="ef-offer-problem">{pickLocalizedText(o, i18n.language, "text")}</p>}
        </div>
        <OfferButtons o={o} onAccepted={onAccepted} />
      </section>
    </div>,
    document.body,
  );
}
