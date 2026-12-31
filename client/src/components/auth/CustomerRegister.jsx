import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { AtSign, Lock, User } from "lucide-react";
import PasswordInput from "../PasswordInput";
import { send, update } from "../../services/app";
import { useAuthWindow } from "../../stores/authWindow";
import Field from "./Field";
import { accountErrors, current, serverField } from "./rules";

export default function CustomerRegister({ onDone, onSignIn }) {
  const { t } = useTranslation();
  const { register: r, handleSubmit, watch } = useForm({ defaultValues: { name: "", username: "", password: "" } });
  const [raised, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const form = useRef(null);
  const check = (a) => accountErrors(a, 10, { simple: true });
  const errors = current(raised, check(watch()));

  async function submit(a) {
    const found = check(a);
    setErrors(found);
    if (Object.keys(found).length) return requestAnimationFrame(() => form.current?.querySelector("[role=alert]")?.scrollIntoView({ block: "center" }));
    setBusy(true);
    const signal = useAuthWindow.getState().signal || undefined;
    const cleanName = a.name.trim();
    const cleanUsername = a.username.trim();
    await send(
      "customer/register",
      { name: cleanName, username: cleanUsername, password: a.password },
      () =>
        // The new account is signed in at once; the sign-in page is only shown if that fails.
        send("login", { username: cleanUsername, password: a.password, portal: "customer" }, undefined, () => (update({ error: "" }), onDone(cleanUsername)), { signal }),
      (msg) => {
        update({ error: "" });
        const field = serverField(msg) || "form";
        setErrors({ [field]: msg, server: field });
      },
    );
    setBusy(false);
  }

  return (
    <>
      <form ref={form} noValidate className="ef-cust-reg" onSubmit={handleSubmit(submit)} aria-label={t("Customer registration")}>
        <Field label="Full name" required error={errors.name}>
          <div className="ef-auth-icon-field">
            <User size={15} className="ef-auth-field-icon" aria-hidden="true" />
            <input autoComplete="name" maxLength={80} placeholder={t("Enter your full name")} data-autofocus {...r("name")} />
          </div>
        </Field>
        <Field label="Username" required error={errors.username}>
          <div className="ef-auth-icon-field">
            <AtSign size={15} className="ef-auth-field-icon" aria-hidden="true" />
            <input autoComplete="username" maxLength={40} placeholder={t("Choose a username")} {...r("username")} />
          </div>
        </Field>
        <Field label="Password" required error={errors.password} hint="At least 10 characters.">
          <div className="ef-auth-icon-field">
            <Lock size={15} className="ef-auth-field-icon" aria-hidden="true" />
            <PasswordInput autoComplete="new-password" maxLength={128} placeholder={t("At least 10 characters")} {...r("password")} />
          </div>
        </Field>
        {errors.form && (
          <p className="ef-note" data-tone="danger" role="alert">
            {t(errors.form)}
          </p>
        )}
        <button className="ef-btn ef-btn-primary w-full" disabled={busy}>
          {t(busy ? "Creating account..." : "Create account")}
        </button>
      </form>
      <p className="ef-auth-foot ef-cust-reg-foot">
        {t("Already registered?")}{" "}
        <button type="button" className="ef-link" onClick={onSignIn}>
          {t("Sign in")}
        </button>
      </p>
    </>
  );
}
