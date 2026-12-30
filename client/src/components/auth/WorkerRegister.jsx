// Worker registration in five steps. Everything entered stays in memory only, so a refresh starts again.
import { useEffect, useRef, useState } from "react";
import { said } from "../../locales";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight, BadgeCheck, Check, Pencil } from "lucide-react";
import PasswordInput from "../PasswordInput";
import PhoneNumberInput from "../PhoneNumberInput";
import DocumentUploadField from "../DocumentUploadField";
import LiveSelfieCapture from "../LiveSelfieCapture";
import LocalityChecklist from "../locations/LocalityChecklist";
import { Fields } from "../admin/ui";
import { send, update } from "../../services/app";
import { LARGEST } from "../../services/upload";
import Field from "./Field";
import HomeLocation, { isPinned } from "./HomeLocation";
import { accountErrors, current, locationErrors, placeFields, serverField } from "./rules";

const STEPS = ["Personal details", "Professional information", "Location details", "Verification documents", "Review and submit"];
const EMPTY = { name: "", phone: "", username: "", email: "", password: "", confirmPassword: "", service: "", experience: "", qualifications: "", address: "" };
const NO_FILES = { pan: null, front: null, back: null, alt: null, address: null, licences: [], photo: null };

export default function WorkerRegister({ catalog, onDone, onBegun }) {
  const { t } = useTranslation();
  const { register: r, handleSubmit, watch, setValue, getValues, reset } = useForm({ defaultValues: EMPTY });
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [raised, setErrors] = useState({});
  const [place, setPlace] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [preferred, setPreferred] = useState([]);
  const [extra, setExtra] = useState([]);
  const [files, setFiles] = useState(NO_FILES);
  const [altId, setAltId] = useState(false);
  const [altType, setAltType] = useState("Driving Licence");
  const [addressType, setAddressType] = useState("Driving Licence");
  const [numbers, setNumbers] = useState({ pan: "", aadhaar: "" });
  const [selfie, setSelfie] = useState({ image: "", mode: "" });
  const [consent, setConsent] = useState(false);
  const [truth, setTruth] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const [done, setDone] = useState(false);
  const top = useRef(null);
  const maxBytes = catalog.maxDocumentBytes || 2097152;
  const professions = (catalog.professions || []).filter((x) => x.kind !== "skill");
  const service = watch("service");
  const others = (catalog.professions || []).filter((x) => x._id !== service);
  const label = (id) => {
    const x = (catalog.professions || []).find((p) => p._id === id);
    return said({ name: id, te: x?.te });
  };
  const put = (key) => (value) => setFiles((f) => ({ ...f, [key]: value }));
  const dirty = !done && (reached > 0 || !!files.pan || !!selfie.image);
  useEffect(() => {
    onBegun?.(dirty);
  }, [dirty]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);

  function check(i) {
    const a = getValues();
    if (i === 0) return accountErrors(a, 10);
    if (i === 1) return a.service ? {} : { service: "Choose your primary profession." };
    if (i === 2) return locationErrors(a, { place, pinned: isPinned(a.lat, a.lng), confirmed, needPin: true });
    const e = {};
    if (i === 3) {
      if (!files.pan) e.pan = "Add your PAN Card.";
      if (altId ? !files.alt : !files.front) e.identity = altId ? "Add the alternative identity document." : "Add the front of your Aadhaar Card.";
      if (!files.address) e.addressProof = "Add your address proof.";
      if (!selfie.image || selfie.mode !== "live_camera") e.selfie = "Take and confirm a live selfie with your camera.";
      const size = [files.pan, files.front, files.back, files.alt, files.address, files.photo, ...files.licences].reduce((n, f) => n + (f?.base64.length || 0), selfie.image.length);
      if (size > LARGEST) e.size = "Your files are too large together. Use smaller files or fewer licences.";
    } else {
      if (!consent) e.consent = "Accept the identity verification consent and data use.";
      if (!truth) e.truth = "Confirm that your details are correct.";
    }
    return e;
  }
  const v = watch();
  const errors = current(raised, check(step));
  function go(i) {
    setStep(i);
    setReached((n) => Math.max(n, i));
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start" }));
  }
  function next() {
    const found = check(step);
    setErrors(found);
    if (!Object.keys(found).length) return go(step + 1);
    requestAnimationFrame(() => top.current?.querySelector("section:not([hidden]) [role=alert]")?.scrollIntoView({ block: "center" }));
  }
  async function submit(a) {
    if (step < 4) return next();
    for (let i = 0; i < 5; i++) {
      const found = check(i);
      if (Object.keys(found).length) {
        setErrors(found);
        return i < 4 && go(i);
      }
    }
    setErrors({});
    const { lat, lng, ...rest } = a;
    const body = {
      ...rest, name: a.name.trim(), ...placeFields(place, a),
      additionalServices: extra.filter((x) => x !== a.service), preferredAreas: preferred.filter((x) => x !== place.area),
      panCard: files.pan.base64, addressProof: files.address.base64, addressProofType: addressType,
      aadhaarAlternative: altId, ...(altId ? { altIdentity: files.alt.base64, altIdentityType: altType } : { aadhaarFront: files.front.base64, ...(files.back && { aadhaarBack: files.back.base64 }) }),
      ...(files.licences.length && { certificates: files.licences.map((x) => x.base64) }), ...(files.photo && { profilePhoto: files.photo.base64 }),
      ...(numbers.pan.trim() && { panNumber: numbers.pan.trim() }), ...(!altId && numbers.aadhaar.trim() && { aadhaarNumber: numbers.aadhaar.trim() }),
      liveSelfie: selfie.image, selfieCaptureMode: selfie.mode, consentAccepted: true,
    };
    setBusy(true);
    setSent(0);
    await send("worker/register", body, () => {
      setDone(true);
      if (onDone) return onDone(a.username);
      reset(EMPTY);
      setFiles(NO_FILES);
      setSelfie({ image: "", mode: "" });
      setPlace(null);
      setPreferred([]);
      setExtra([]);
      setConsent(false);
      setTruth(false);
      setNumbers({ pan: "", aadhaar: "" });
      setStep(0);
      setReached(0);
    }, (msg) => {
      // Everything stays filled in, so the person can correct one thing or simply try again.
      update({ error: "" });
      const field = serverField(msg);
      setErrors({ [field || "form"]: msg, server: field || "form" });
      if (field) go(0);
    }, { onUploadProgress: (e) => e.total && setSent(Math.round((e.loaded / e.total) * 100)) });
    setBusy(false);
  }
  const alert = (k) => errors[k] && <small key={k} className="ef-danger-text" role="alert">{t(errors[k])}</small>;
  const review = [
    [0, [["Full name", v.name], ["Mobile number", v.phone], ["Username", v.username], ["Email address", v.email]]],
    [1, [["Primary profession", label(v.service)], ["Additional professions and skills", extra.filter((x) => x !== v.service).map(label).join(", ")], ["Experience", v.experience], ["Qualifications", v.qualifications]]],
    [2, [["Locality", place?.name], ["District", [place?.district, place?.state].filter(Boolean).join(", ")], ["Residential address", v.address], ["Other service localities", preferred.filter((x) => x !== place?.area).join(", ")], ["Map location", confirmed && t("Confirmed on the map")]]],
    [3, [["PAN Card", files.pan?.name], altId ? [altType, files.alt?.name] : ["Aadhaar Card", [files.front?.name, files.back?.name].filter(Boolean).join(", ")], ["Address Proof", files.address && t(addressType) + ", " + files.address.name], ["Licences and certificates", files.licences.map((x) => x.name).join(", ")], ["Profile photograph", files.photo?.name], ["Live Selfie", selfie.image && t("Taken with the camera")]]],
  ];
  return (
    <form noValidate ref={top} onSubmit={handleSubmit(submit)} aria-label={t("Worker registration")} className="ef-wizard">
      <ol className="ef-stepper" aria-label={t("Registration steps")}>
        {STEPS.map((name, i) => (
          <li key={name} data-state={i === step ? "current" : i < reached || i < step ? "done" : "todo"} aria-current={i === step ? "step" : undefined}>
            <button type="button" disabled={i > reached || busy} onClick={() => (i <= step ? go(i) : next())}>
              <span className="ef-stepper-no">{i !== step && (i < reached || i < step) ? <Check size={14} aria-hidden="true" /> : i + 1}</span>
              <span className="ef-stepper-name">{t(name)}</span>
            </button>
          </li>
        ))}
      </ol>
      <p className="ef-stepper-now">{t("Step {{n}} of 5", { n: step + 1 })}: <b>{t(STEPS[step])}</b></p>

      <section hidden={step !== 0} aria-label={t(STEPS[0])}>
        <div className="ef-form-grid">
          <Field label="Full name" required error={errors.name}><input autoComplete="name" maxLength={80} {...r("name")} /></Field>
          <Field label="Mobile number" required error={errors.phone}><PhoneNumberInput {...r("phone")} /></Field>
          <Field label="Username" required error={errors.username}><input autoComplete="username" maxLength={40} {...r("username")} /></Field>
          <Field label="Email address (optional)" error={errors.email}><input type="email" autoComplete="email" {...r("email")} /></Field>
          <Field label="Password" required error={errors.password} hint="At least 10 characters."><PasswordInput autoComplete="new-password" {...r("password")} /></Field>
          <Field label="Confirm password" required error={errors.confirmPassword}><PasswordInput autoComplete="new-password" {...r("confirmPassword")} /></Field>
        </div>
      </section>

      <section hidden={step !== 1} aria-label={t(STEPS[1])}>
        <div className="ef-form-grid">
          <Field label="Primary profession" required error={errors.service}>
            <select {...r("service")}>
              <option value="">{t("Choose a profession")}</option>
              {professions.map((x) => <option key={x._id} value={x._id}>{label(x._id)}</option>)}
            </select>
          </Field>
          <Field label="Years of experience (optional)"><input maxLength={300} placeholder={t("For example, 5 years")} {...r("experience")} /></Field>
          <Field span label="Qualifications and professional details (optional)" hint="Courses, trade certificates or licences you hold."><input maxLength={300} {...r("qualifications")} /></Field>
        </div>
        <fieldset className="ef-auth-stack">
          <legend className="ef-label">{t("Additional professions and skills (optional)")}</legend>
          <div className="ef-choice-grid">
            {others.map((x) => (
              <label key={x._id} className="ef-choice">
                <input type="checkbox" checked={extra.includes(x._id)} onChange={() => setExtra(extra.includes(x._id) ? extra.filter((y) => y !== x._id) : [...extra, x._id].slice(0, 12))} />
                <span>{label(x._id)}</span>
              </label>
            ))}
          </div>
          <small>{t("Your Agent approves each additional profession or skill separately.")}</small>
        </fieldset>
      </section>

      <section hidden={step !== 2} aria-label={t(STEPS[2])}>
        <HomeLocation {...{ watch, setValue, r, place, setPlace, confirmed, setConfirmed }} worker>
          <div>
            <span className="ef-label">{t("Other service localities (optional)")}</span>
            <LocalityChecklist items={catalog.localities} value={preferred} onChange={setPreferred} exclude={place?.area ? [place.area] : []} label="Preferred service areas" />
          </div>
        </HomeLocation>
        {["area", "address", "pin"].map(alert)}
      </section>

      <section hidden={step !== 3} aria-label={t(STEPS[3])}>
        <p className="ef-muted">{t("PDF, PNG or JPG, up to {{kb}} KB each. Hide the first 8 digits of your Aadhaar number where you can.", { kb: Math.round(maxBytes / 1024) })}</p>
        <div className="ef-upload-grid">
          <DocumentUploadField label="PAN Card" ariaLabel="PAN Card Upload" required maxBytes={maxBytes} value={files.pan} onChange={put("pan")} error={errors.pan}>
            <input aria-label={t("PAN Number (optional)")} placeholder={t("PAN number (optional, stored masked)")} maxLength={10} value={numbers.pan} onChange={(e) => setNumbers({ ...numbers, pan: e.target.value })} />
          </DocumentUploadField>
          {altId ? (
            <DocumentUploadField label="Alternative Government ID" ariaLabel="Alternative ID Upload" required maxBytes={maxBytes} subtypeOptions={["Driving Licence", "Voter ID", "Passport"]} subtypeValue={altType} onSubtypeChange={setAltType} subtypeAriaLabel="Alternative ID Type" value={files.alt} onChange={put("alt")} error={errors.identity} />
          ) : (
            <>
              <DocumentUploadField label="Aadhaar Card (Front)" ariaLabel="Aadhaar Front Upload" required maxBytes={maxBytes} value={files.front} onChange={put("front")} error={errors.identity}>
                <input aria-label={t("Aadhaar Last 4 Digits (optional)")} placeholder={t("Aadhaar last 4 digits (optional, stored masked)")} maxLength={14} value={numbers.aadhaar} onChange={(e) => setNumbers({ ...numbers, aadhaar: e.target.value })} />
              </DocumentUploadField>
              <DocumentUploadField label="Aadhaar Card (Back)" ariaLabel="Aadhaar Back Upload" maxBytes={maxBytes} value={files.back} onChange={put("back")} />
            </>
          )}
          <DocumentUploadField label="Address Proof" ariaLabel="Address Proof Upload" required maxBytes={maxBytes} subtypeOptions={["Driving Licence", "Voter ID", "Utility Bill", "Passport", "Other"]} subtypeValue={addressType} onSubtypeChange={setAddressType} subtypeAriaLabel="Address Proof Type" value={files.address} onChange={put("address")} error={errors.addressProof} />
          <DocumentUploadField label="Licences and certificates" ariaLabel="Business Licences Upload" description="Trade certificates or business licences, where they apply." multiple maxBytes={maxBytes} values={files.licences} onChangeMultiple={put("licences")} />
          <DocumentUploadField label="Profile photograph" ariaLabel="Profile Photo Upload" imagesOnly maxBytes={maxBytes} value={files.photo} onChange={put("photo")} />
          <LiveSelfieCapture required value={selfie.image} onChange={(image, mode) => setSelfie({ image, mode })} error={errors.selfie} />
        </div>
        <label className="ef-check">
          <input type="checkbox" checked={altId} onChange={(e) => setAltId(e.target.checked)} />
          <span>{t("Use another government identity document instead of Aadhaar")}</span>
        </label>
        {alert("size")}
      </section>

      <section hidden={step !== 4} aria-label={t(STEPS[4])}>
        {review.map(([i, items]) => (
          <div key={i} className="ef-review-part">
            <div className="ef-review-part-head">
              <h3>{t(STEPS[i])}</h3>
              <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" disabled={busy} aria-label={t("Edit") + " " + t(STEPS[i])} onClick={() => go(i)}>
                <Pencil size={14} aria-hidden="true" /> {t("Edit")}
              </button>
            </div>
            <Fields columns={2} items={items.filter((x) => x[1]).map(([k, x]) => [t(k), x])} />
          </div>
        ))}
        <label className="ef-check">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} aria-label={t("Accept identity verification consent")} />
          <span>{t("I consent to EasyFIX securely storing these verification documents and my live selfie solely for onboarding, safety, and regulatory compliance. Documents are retained securely under access-controlled storage and never shared publicly.")}</span>
        </label>
        {alert("consent")}
        <label className="ef-check">
          <input type="checkbox" checked={truth} onChange={(e) => setTruth(e.target.checked)} aria-label={t("Confirm details are correct")} />
          <span>{t("My details and documents are correct, and I accept a document check and a home visit by an EasyFIX Agent.")}</span>
        </label>
        {alert("truth")}
        {errors.form && <p className="ef-note" data-tone="danger" role="alert">{t(errors.form)} {t("Your details are still here. Correct them or try again.")}</p>}
        {busy && (
          <div role="status">
            <small>{sent < 100 ? t("Uploading {{n}}%", { n: sent }) : t("Checking your documents...")}</small>
            <div className="ef-progress-track"><div className="ef-progress-fill" style={{ width: sent + "%" }} /></div>
          </div>
        )}
      </section>

      <div className="ef-form-actions ef-wizard-actions">
        {step > 0 && (
          <button type="button" className="ef-btn ef-btn-secondary" disabled={busy} onClick={() => (setErrors({}), go(step - 1))}>
            <ArrowLeft size={16} aria-hidden="true" /> {t("Back")}
          </button>
        )}
        {step < 4 ? (
          <button key="next" type="button" className="ef-btn ef-btn-primary" onClick={next}>
            {t("Continue")} <ArrowRight size={16} aria-hidden="true" />
          </button>
        ) : (
          <button key="submit" className="ef-btn ef-btn-primary" disabled={busy}>
            <BadgeCheck size={16} aria-hidden="true" /> {t(busy ? "Submitting..." : "Submit application")}
          </button>
        )}
      </div>
    </form>
  );
}
