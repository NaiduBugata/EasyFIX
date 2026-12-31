import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Calendar, Clock, FileText, Info, Upload, X, Zap } from "lucide-react";
import { said } from "../locales";
import CatalogImage from "./CatalogImage";
import BookingPlace from "./BookingPlace";
import { formatAddress } from "./addresses/AddressForm";
import { priced, lengthOf } from "./catalogPrice";
import { Button as B } from "./ui/button";
import { fail, send } from "../services/app";
import { useUI } from "../stores/ui";
import { fitted } from "../services/upload";
import PhoneNumberInput from "./PhoneNumberInput";
import { PHONE_ERROR, isPhone } from "../services/phone";
import { MAX_VOICE_WORDS, countWords } from "../services/speech";
import VoiceTextField from "./VoiceTextField";

/** Compact single-screen booking form (60% service details / 40% booking summary). */
export default function BookingForm({ catalog, addresses = [], user, item, start, onBack: back, onBooked }) {
  const [request] = useState(() => ({ id: crypto.randomUUID() }));
  const { busy } = useUI();
  const picked = item;
  const { t } = useTranslation();
  const [bookingType, setBookingType] = useState(start?.type || "immediate");
  const [photos, setPhotos] = useState([]);
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [availability, setAvailability] = useState(null);
  const [missingAddrErr, setMissingAddrErr] = useState("");
  const [contactPhone, setContactPhone] = useState(user?.phone || "");
  const [textLang, setTextLang] = useState("");
  const nav = useNavigate();
  const form = useForm({ defaultValues: { scheduled: start?.when || "", text: "" } });
  const { register: r, handleSubmit, watch, setValue } = form;

  const selectedAddr = (addresses || []).find((a) => a._id === selectedAddressId) || null;
  // The newest record, so that a price changed by the Admin meanwhile is the one shown.
  const s = picked && priced((catalog?.items || []).find((x) => x._id === picked._id) || picked, selectedAddr?.area || start?.area);
  const category = (catalog?.services || []).find((x) => x._id === s?.category);
  const gone = s && !(catalog?.items || []).some((x) => x._id === s._id);
  const title = s && said(s);
  const maxDocBytes = catalog?.maxDocumentBytes || 2097152;
  const canBook = Boolean(selectedAddr && availability && !availability.checking && availability.serviceAvailable && !gone);
  const scheduledVal = bookingType === "scheduled" ? watch("scheduled") : "";

  if (!s) return null;

  async function handleFiles(files) {
    const remaining = Math.max(0, 5 - photos.length);
    const chosenList = [...(files || [])].slice(0, remaining || 5);
    const next = remaining ? [...photos] : [];
    for (const chosen of chosenList) {
      const f = await fitted(chosen);
      if (f.size > maxDocBytes) {
        fail(Error(`File ${f.name} exceeds size limit.`));
        continue;
      }
      const dataUrl = await new Promise((res) => {
        const rd = new FileReader();
        rd.onload = () => res(String(rd.result || ""));
        rd.readAsDataURL(f);
      });
      next.push({
        id: crypto.randomUUID(),
        name: f.name,
        base64: dataUrl.split(",")[1] || "",
        preview: chosen.type.startsWith("image/") ? dataUrl : "",
      });
    }
    setPhotos(next.slice(0, 5));
  }

  return (
    <div className="ef-page ef-book-page">
      <header className="ef-book-header">
        <div className="min-w-0">
          <h1>{t("Book") + ": " + title}</h1>
          <p className="ef-page-desc">{t("Provide service details and select a saved service address.")}</p>
        </div>
        <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={back}>
          <ArrowLeft size={15} aria-hidden="true" /> {t("Back")}
        </button>
      </header>

      <form
        noValidate
        className="ef-book-grid"
        onSubmit={handleSubmit((a) => {
          setMissingAddrErr("");
          if (!selectedAddr) {
            setMissingAddrErr("Please add or select a service address before booking.");
            return;
          }
          if (availability?.checking) {
            setMissingAddrErr("Validating service availability. Please wait a moment.");
            return;
          }
          if (!availability?.serviceAvailable) {
            setMissingAddrErr(availability?.message || "Selected service is unavailable at this address.");
            return;
          }
          if (!(a.text || "").trim()) {
            setMissingAddrErr("Please describe your issue.");
            return;
          }
          if (countWords(a.text) > MAX_VOICE_WORDS) {
            setMissingAddrErr("Issue description must be 500 words or fewer.");
            return;
          }
          if (bookingType === "scheduled" && !a.scheduled) {
            setMissingAddrErr("Please select a preferred date and time.");
            return;
          }
          if (!user?.phone && !isPhone(contactPhone)) {
            setMissingAddrErr(PHONE_ERROR);
            return;
          }
          const schedVal = bookingType === "scheduled" ? a.scheduled : "";
          const payload = {
            addressId: selectedAddr._id,
            area: selectedAddr.area,
            city: selectedAddr.city || "",
            houseNo: selectedAddr.houseNo || "",
            street: selectedAddr.street || "",
            landmark: selectedAddr.landmark || "",
            pinCode: selectedAddr.pinCode || "",
            address: selectedAddr.address || formatAddress(selectedAddr),
            ...(!user?.phone ? { phone: contactPhone.trim() } : {}),
            ...(selectedAddr.lat != null && selectedAddr.lng != null ? { lat: Number(selectedAddr.lat), lng: Number(selectedAddr.lng) } : {}),
            problem: a.problem || "",
            text: a.text,
            textLang,
            serviceId: s._id,
            fee: s.pricing.inspection,
            requestId: request.id,
            photos: photos.map((p) => p.base64),
            scheduled: schedVal ? Date.parse(schedVal + "+05:30") / 1000 : 0,
          };
          return send("book", payload, () => {
            setPhotos([]);
            setBookingType("immediate");
            request.id = crypto.randomUUID();
            onBooked?.();
            nav("/customer/Bookings");
          });
        })}
      >
        <section className="ef-book-panel ef-book-main" aria-label={t("Service details")}>
          <h2 className="ef-book-sec-title">{t("Service details")}</h2>

          <div className="ef-book-fields">
            {category?.problems?.length > 0 && (
              <label className="ef-label">
                <span className="ef-label-row">
                  {t("Problem type")} <small className="ef-opt">({t("optional")})</small>
                </span>
                <select aria-label={t("Problem type")} {...r("problem")}>
                  <option value="">{title}</option>
                  {[...new Set(category.problems)].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
            )}

            <VoiceTextField
              label="Issue description"
              required
              multiline
              name="text"
              placeholder="Describe your issue"
              className="ef-book-textarea"
              value={watch("text") || ""}
              detectedLang={textLang}
              onDetectedLangChange={setTextLang}
              onChangeValue={(val, lang) => {
                setValue("text", val, { shouldDirty: true, shouldTouch: true });
                if (lang) setTextLang(lang);
                else if (!val.trim()) setTextLang("");
                if (missingAddrErr) setMissingAddrErr("");
              }}
            />

            <div className="ef-label">
              <span className="ef-label-row">
                {t("Supporting photographs")} <small className="ef-opt">({t("optional")})</small>
              </span>
              <div className="ef-book-upload">
                <div className="ef-book-upload-bar">
                  <label className="ef-btn ef-btn-secondary ef-btn-xs ef-upload-trigger">
                    <Upload size={14} aria-hidden="true" />
                    <span>{t(photos.length ? "Add more" : "Upload photos")}</span>
                    <input
                      type="file"
                      multiple
                      className="ef-sr-input"
                      aria-label={t("Issue photographs")}
                      accept="image/png,image/jpeg,application/pdf"
                      onChange={async (e) => {
                        await handleFiles(e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <span className="ef-muted ef-upload-hint">
                    {photos.length ? `${photos.length}/5 ${t("attached")}` : t("Up to 5 JPG, PNG or PDF")}
                  </span>
                </div>
                {!!photos.length && (
                  <div className="ef-photo-chips" role="list" aria-label={t("Attached files")}>
                    {photos.map((p) => (
                      <span key={p.id} className="ef-photo-chip" role="listitem">
                        {p.preview ? <img src={p.preview} alt="" /> : <FileText size={13} aria-hidden="true" />}
                        <span className="ef-photo-name" title={p.name}>
                          {p.name}
                        </span>
                        <button
                          type="button"
                          className="ef-photo-rm"
                          aria-label={t("Remove file")}
                          onClick={() => setPhotos((cur) => cur.filter((x) => x.id !== p.id))}
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <BookingPlace
              user={user}
              addresses={addresses}
              catalog={catalog}
              serviceId={s._id}
              selectedId={selectedAddressId}
              onSelect={(id) => {
                setSelectedAddressId(id);
                setMissingAddrErr("");
              }}
              availability={availability}
              onAvailabilityChange={setAvailability}
            />

            <div className="ef-label">
              <span className="ef-label-row">{t("Booking type")}</span>
              <div className="ef-book-type-grid" role="radiogroup" aria-label={t("Booking type")}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={bookingType === "immediate"}
                  className="ef-book-type-btn"
                  data-on={bookingType === "immediate" ? "" : undefined}
                  onClick={() => setBookingType("immediate")}
                >
                  <Zap size={15} aria-hidden="true" />
                  <span>{t("Immediate Booking")}</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={bookingType === "scheduled"}
                  className="ef-book-type-btn"
                  data-on={bookingType === "scheduled" ? "" : undefined}
                  onClick={() => setBookingType("scheduled")}
                >
                  <Calendar size={15} aria-hidden="true" />
                  <span>{t("Schedule Later")}</span>
                </button>
              </div>
            </div>

            {(bookingType === "scheduled" || !user?.phone) && (
              <div className="ef-book-row-2">
                {bookingType === "scheduled" && (
                  <label className="ef-label">
                    <span className="ef-label-row">
                      {t("Preferred date and time (IST)")} <span className="ef-req" aria-hidden="true">*</span>
                    </span>
                    <input type="datetime-local" required {...r("scheduled")} />
                  </label>
                )}

                {!user?.phone && (
                  <label className="ef-label">
                    <span className="ef-label-row">
                      {t("Contact mobile number")} <span className="ef-req" aria-hidden="true">*</span>
                    </span>
                    <PhoneNumberInput
                      required
                      value={contactPhone}
                      onChange={(e) => {
                        setContactPhone(e.target.value);
                        setMissingAddrErr("");
                      }}
                    />
                  </label>
                )}
              </div>
            )}

            {missingAddrErr && (
              <p className="ef-note" data-tone="danger" role="alert">
                {t(missingAddrErr)}
              </p>
            )}
          </div>
        </section>

        <aside className="ef-book-panel ef-book-summary" aria-label={t("Booking summary")}>
          <h2 className="ef-book-sec-title">{t("Booking summary")}</h2>

          <div className="ef-book-svc-head">
            <div className="ef-book-thumb">
              <CatalogImage id={s.image} alt={s.alt} />
            </div>
            <div className="ef-book-svc-meta">
              <strong>{title}</strong>
              <span className="ef-muted">{said(category || { name: s.category })}</span>
              {s.duration > 0 && (
                <span className="ef-book-svc-dur">
                  <Clock size={12} aria-hidden="true" /> {lengthOf(s.duration, t)}
                </span>
              )}
            </div>
          </div>

          {gone && (
            <p className="ef-note" data-tone="danger" role="alert">
              {t("This service is currently unavailable.")}
            </p>
          )}

          <dl className="ef-book-sum-list">
            {watch("problem") && (
              <div>
                <dt>{t("Problem")}</dt>
                <dd>{watch("problem")}</dd>
              </div>
            )}
            <div>
              <dt>{t("Service Address")}</dt>
              <dd>{selectedAddr ? `${t(selectedAddr.label || "Home")} · ${formatAddress(selectedAddr)}` : "—"}</dd>
            </div>
            <div>
              <dt>{t("Schedule")}</dt>
              <dd>{bookingType === "scheduled" ? (scheduledVal ? scheduledVal.replace("T", " ") : t("Choose schedule")) : t("Immediate")}</dd>
            </div>
            {s.pricing.type === "starting" && (
              <div>
                <dt>{t("Starting price")}</dt>
                <dd>₹{s.pricing.base}</dd>
              </div>
            )}
            {s.pricing.type === "fixed" && (
              <div>
                <dt>{t("Fixed price")}</dt>
                <dd>₹{s.pricing.base}</dd>
              </div>
            )}
            {s.pricing.discount > 0 && (
              <div>
                <dt>{t("Discount")}</dt>
                <dd>{s.pricing.discount}%</dd>
              </div>
            )}
            {s.pricing.cancellation > 0 && (
              <div>
                <dt>{t("Cancellation charge")}</dt>
                <dd>₹{s.pricing.cancellation}</dd>
              </div>
            )}
          </dl>

          <div className="ef-book-sum-foot">
            <div className="ef-book-fee-box">
              <div className="ef-book-fee-row">
                <span>{t("Inspection fee")}</span>
                <strong>₹{s.pricing.inspection}</strong>
              </div>
              <p className="ef-book-fee-note">
                <Info size={13} aria-hidden="true" />
                <span>{t("Covers the inspection visit only; repair starts after you approve the quote.")}</span>
              </p>
            </div>

            <B className="ef-book-submit w-full" disabled={busy > 0 || !canBook}>
              {t("Book service")}
            </B>
          </div>
        </aside>
      </form>
    </div>
  );
}
