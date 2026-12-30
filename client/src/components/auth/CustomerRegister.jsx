import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { KeyRound, MapPin, UserRound } from "lucide-react";
import PasswordInput from "../PasswordInput";
import PhoneNumberInput from "../PhoneNumberInput";
import { send, update } from "../../services/app";
import { useAuthWindow } from "../../stores/authWindow";
import Field from "./Field";
import LocationPicker from "../locations/LocationPicker";
import { chosenPlace } from "../../stores/choice";
import { accountErrors, current, locationErrors, placeFields, serverField } from "./rules";

function Part({ icon: Icon, title, children }) {
  const { t } = useTranslation();
  return (
    <section className="ef-auth-part">
      <h2>
        <Icon size={16} aria-hidden="true" /> {t(title)}
      </h2>
      {children}
    </section>
  );
}

export default function CustomerRegister({ onDone, onSignIn }) {
  const { t } = useTranslation();
  const { register: r, handleSubmit, watch } = useForm({ defaultValues: { name: "", phone: "", username: "", email: "", password: "", confirmPassword: "", address: "" } });
  const [place, setPlace] = useState(chosenPlace);
  const [consent, setConsent] = useState(false);
  const [raised, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const form = useRef(null);
  const check = (a) => ({
    ...accountErrors(a), ...locationErrors(a, { place }),
    ...(!consent && { consent: "Accept the use of your details to continue." }),
  });
  const errors = current(raised, check(watch()));
  async function submit(a) {
    const found = check(a);
    setErrors(found);
    if (Object.keys(found).length) return requestAnimationFrame(() => form.current?.querySelector("[role=alert]")?.scrollIntoView({ block: "center" }));
    setBusy(true);
    const signal = useAuthWindow.getState().signal || undefined;
    await send("customer/register", { ...a, name: a.name.trim(), ...placeFields(place, a), consentAccepted: true }, () =>
      // The new account is signed in at once; the sign-in page is only shown if that fails.
      send("login", { username: a.username, password: a.password, portal: "customer" }, undefined, () => (update({ error: "" }), onDone(a.username)), { signal }), (msg) => {
      update({ error: "" });
      const field = serverField(msg) || "form";
      setErrors({ [field]: msg, server: field });
    });
    setBusy(false);
  }
  return (
    <form ref={form} noValidate onSubmit={handleSubmit(submit)} aria-label={t("Customer registration")}>
      <Part icon={UserRound} title="Personal information">
        <div className="ef-form-grid">
          <Field label="Full name" required error={errors.name}><input autoComplete="name" maxLength={80} {...r("name")} /></Field>
          <Field label="Mobile number" required error={errors.phone}><PhoneNumberInput {...r("phone")} /></Field>
          <Field label="Username" required error={errors.username}><input autoComplete="username" maxLength={40} {...r("username")} /></Field>
          <Field label="Email address (optional)" error={errors.email}><input type="email" autoComplete="email" {...r("email")} /></Field>
        </div>
      </Part>
      <Part icon={MapPin} title="Location information">
        <LocationPicker compact value={place} onChange={setPlace} />
        {errors.area && <small className="ef-danger-text" role="alert">{t(errors.area)}</small>}
        <Field label="Complete residential address" required error={errors.address}><input autoComplete="street-address" maxLength={300} placeholder={t("House number, street and landmark")} {...r("address")} /></Field>
      </Part>
      <Part icon={KeyRound} title="Account security">
        <div className="ef-form-grid">
          <Field label="Password" required error={errors.password} hint="At least 10 characters."><PasswordInput autoComplete="new-password" {...r("password")} /></Field>
          <Field label="Confirm password" required error={errors.confirmPassword}><PasswordInput autoComplete="new-password" {...r("confirmPassword")} /></Field>
        </div>
        <label className="ef-check">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} aria-label={t("Accept use of details")} />
          <span>{t("I agree that EasyFIX stores my name, mobile number and address, and shares them with the Worker assigned to my booking.")}</span>
        </label>
        {errors.consent && <small className="ef-danger-text" role="alert">{t(errors.consent)}</small>}
      </Part>
      {errors.form && <p className="ef-note" data-tone="danger" role="alert">{t(errors.form)}</p>}
      <div className="ef-glass-send">
        <button className="ef-btn ef-btn-primary w-full" disabled={busy}>{t(busy ? "Creating account..." : "Create account")}</button>
        <p className="ef-auth-foot">{t("Already registered?")} <button type="button" className="ef-link" onClick={onSignIn}>{t("Sign in")}</button></p>
      </div>
    </form>
  );
}
