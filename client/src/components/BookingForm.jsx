import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { said } from "../locales";
import CatalogImage from "./CatalogImage";
import BookingPlace, { isMarked } from "./BookingPlace";
import { priced, lengthOf } from "./catalogPrice";
import { Fields, PageHeader, Section } from "./admin/ui";
import { Button as B } from "./ui/button";
import { fail, send } from "../services/app";
import { useUI } from "../stores/ui";
import { fitted } from "../services/upload";

/** Booking one service, chosen in the marketplace together with the place and time. */
export default function BookingForm({ catalog, addresses, user, item, start, onBack: back, onBooked }) {
  const [request] = useState(()=>({id:crypto.randomUUID()}));
  const { busy } = useUI();
  const picked = item;
  const { t } = useTranslation();
  const [bookingType, setBookingType] = useState(start?.type || "immediate");
  const [photos, setPhotos] = useState([]);
  const [confirmed, setConfirmed] = useState(false);
  const [missing, setMissing] = useState(false);
  const spot = useRef(null);
  const nav = useNavigate();
  const form = useForm({ defaultValues: { scheduled: start?.when || "", saveAddress: true } });
  const { register: r, handleSubmit, watch } = form;
  const allLocs = catalog?.localities || (catalog?.areas || []).map((id) => ({ _id: id, name: id, city: "" }));
  // The newest record, so that a price changed by the Admin meanwhile is the one shown.
  const s = picked && priced((catalog?.items || []).find((x) => x._id === picked._id) || picked, watch("area"));
  const category = (catalog?.services || []).find((x) => x._id === s?.category);
  const gone = s && !(catalog?.items || []).some((x) => x._id === s._id);
  const title = s && said(s);
  const serviceLocs = allLocs.filter((loc) => [s?.areas, category?.areas].every((only) => !only?.length || only.includes(loc._id)));
  const maxDocBytes = catalog?.maxDocumentBytes || 2097152;
  const place = serviceLocs.find((loc) => loc._id === watch("area"));
  if (s)
    return (
      <div className="ef-page">
        <PageHeader
          title={t("Book") + ": " + title}
          description="Provide service details and confirm the exact service location."
          actions={
            <button type="button" className="ef-btn ef-btn-secondary" onClick={back}>
              {t("Back")}
            </button>
          }
        />
        <form
          className="ef-workspace"
          onSubmit={handleSubmit((a) => {
            if (!confirmed || !isMarked(a.lat, a.lng)) {
              setMissing(true);
              return spot.current?.querySelector(".ef-place-map")?.scrollIntoView({ block: "center" });
            }
            const schedVal = bookingType === "scheduled" ? a.scheduled : "";
            const payload = {
              ...a,
              serviceId: s._id,
              fee: s.pricing.inspection,
              requestId: request.id,
              photos: photos.map((p) => p.base64),
              scheduled: schedVal ? Date.parse(schedVal + "+05:30") / 1000 : 0,
            };
            payload.lat = Number(a.lat);
            payload.lng = Number(a.lng);
            return send(
              "book",
              payload,
              () => {
                setPhotos([]);
                setBookingType("immediate");
                request.id = crypto.randomUUID();
                onBooked?.();
                nav("/customer/Bookings");
              },
            );
          })}
        >
          <Section title={t("Service details and location")}>
            <div className="space-y-3">
              <div className="ef-form-grid">
                {category?.problems?.length > 0 && (
                  <label className="ef-label ef-span">
                    {t("Problem type")}
                    <select aria-label={t("Problem type")} {...r("problem")}>
                      <option value="">{title}</option>
                      {[...new Set(category.problems)].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <label className="ef-label">
                {t("Issue description")}{" "}<span className="ef-req">*</span>
                <textarea required placeholder={t("Describe your issue")} {...r("text")} />
              </label>
              <label className="ef-label">
                {t("Additional instructions")}
                <input placeholder={t("Additional instructions (optional)")} {...r("instructions")} />
              </label>
              <label className="ef-label">
                {t("Supporting photographs (optional)")}
                <input
                  type="file"
                  multiple
                  aria-label={t("Issue photographs")}
                  accept="image/png,image/jpeg,application/pdf"
                  onChange={async (e) => {
                    const list = [];
                    for (const chosen of [...(e.target.files || [])].slice(0, 5)) {
                      const f = await fitted(chosen);
                      if (f.size > maxDocBytes) {
                        fail(Error(`File ${f.name} exceeds size limit.`));
                        continue;
                      }
                      const b64 = await new Promise((res) => {
                        const rd = new FileReader();
                        rd.onload = () => res(String(rd.result || "").split(",")[1] || "");
                        rd.readAsDataURL(f);
                      });
                      list.push({ name: f.name, base64: b64 });
                    }
                    setPhotos(list);
                  }}
                />
              </label>
              {!!photos.length && <small className="text-green-700 block">{photos.length}{" "}{t("file(s) attached.")}</small>}
              <div ref={spot}>
                <BookingPlace {...{ form, user, addresses, confirmed, setConfirmed, missing }} start={start?.area} exact={start?.point && start} localities={allLocs} offered={serviceLocs} serviceId={s._id} centre={(catalog?.cities || []).find((x) => x._id === place?.city)?.center} />
              </div>
            </div>
          </Section>

          <Section title="Booking summary" className="ef-ops-side">
            <div className="space-y-4">
              <CatalogImage id={s.image} alt={s.alt} />
              {gone && <p className="ef-note" data-tone="danger" role="alert">{t("This service is currently unavailable.")}</p>}
              <Fields
                columns={1}
                items={[
                  ["Service", title],
                  ["Category", said(category || { name: s.category })],
                  watch("problem") && ["Problem", watch("problem")],
                  ["Inspection fee", `₹${s.pricing.inspection}`],
                  s.pricing.discount > 0 && ["Discount", `${s.pricing.discount}%`],
                  s.pricing.type === "starting" && ["Starting price", `₹${s.pricing.base}`],
                  s.pricing.type === "fixed" && ["Fixed price", `₹${s.pricing.base}`],
                  s.pricing.cancellation > 0 && ["Cancellation charge", `₹${s.pricing.cancellation}`],
                  s.duration > 0 && ["Usual duration", lengthOf(s.duration, t)],
                  ["Address", [watch("address"), watch("area")].filter(Boolean).join(", ") || "—"],
                  ["Schedule", bookingType === "scheduled" ? watch("scheduled") || "Choose schedule" : "Immediate"],
                ].filter(Boolean)}
              />
              <p className="ef-note" data-tone="info">
                {t("The inspection fee covers the visit only. The professional then sends a quotation, and the repair starts after you approve it.")}
              </p>
              <label className="ef-label">
                {t("Booking type")}
                <select aria-label={t("Booking type")} value={bookingType} onChange={(e) => setBookingType(e.target.value)}>
                  <option value="immediate">{t("Immediate booking")}</option>
                  <option value="scheduled">{t("Scheduled booking")}</option>
                </select>
              </label>
              {bookingType === "scheduled" && (
                <label className="ef-label">
                  {t("Preferred date and time (IST). Leave one hour between scheduled requests.")}
                  <input type="datetime-local" required {...r("scheduled")} />
                </label>
              )}
              <div className="ef-btn-row">
                <B disabled={busy > 0 || gone}>{t("Book service")}</B>
                <button type="button" className="ef-btn ef-btn-secondary" onClick={back}>
                  {t("Back")}
                </button>
              </div>
            </div>
          </Section>
        </form>
      </div>
    );
  return null;
}
