// The parts of the glass sign-in panel that the Customer's window and the other portals' sign-in pages share.
import { useLayoutEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Smartphone } from "lucide-react";
import PasswordInput from "../PasswordInput";
import PhoneNumberInput from "../PhoneNumberInput";
import { send, update } from "../../services/app";
import { useAuthWindow } from "../../stores/authWindow";

export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Returns where the form goes, and a function that notes the size of the panel just before the form changes. */
export function usePanelTurn(shown, duration) {
  const glass = useRef(null);
  const size = useRef(null);
  const measure = () => {
    const panel = glass.current?.closest(".ef-dialog");
    size.current = panel && { width: panel.offsetWidth + "px", height: panel.offsetHeight + "px" };
  };
  // From one form to the next the panel changes its width and height instead of jumping.
  useLayoutEffect(() => {
    const panel = glass.current?.closest(".ef-dialog");
    const from = size.current;
    size.current = null;
    if (!panel || !from || still()) return;
    // The new form is laid out at its final width at once, so nothing in it wraps differently on the way.
    const inside = glass.current;
    inside.style.width = inside.offsetWidth + "px";
    panel.dataset.turning = "";
    const move = panel.animate([from, { width: panel.offsetWidth + "px", height: panel.offsetHeight + "px" }], { duration, easing: "cubic-bezier(0.32, 0.72, 0, 1)" });
    const done = () => {
      inside.style.width = "";
      if (glass.current === inside) delete panel.dataset.turning;
    };
    move.finished.then(done, done);
    return () => move.cancel();
  }, [shown]);
  return [glass, measure];
}

export function PanelHead({ title }) {
  const { t } = useTranslation();
  return <div className="ef-glass-head"><h2>{t(title)}</h2></div>;
}

/** `go` changes the form in the panel; `otp` and `join` are the ways in that this portal offers besides the password. */
export function SignIn({ portal, title = "Customer sign in", username = "", note, noteTone = "info", children, go, otp, join }) {
  const { t } = useTranslation();
  const { register: r, handleSubmit } = useForm({ defaultValues: { username, password: "" } });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <form
        aria-label={t(title)}
        onSubmit={handleSubmit(async (a) => {
          setError("");
          setBusy(true);
          await send("login", { ...a, portal }, undefined, (msg) => (setError(msg), update({ error: "" })), { signal: useAuthWindow.getState().signal || undefined });
          setBusy(false);
        })}
      >
        {note && <p className="ef-note" data-tone={noteTone} role="status">{t(note)}</p>}
        {children}
        <label className="ef-label">
          {t("Email or username")}
          <input required minLength={3} data-autofocus autoComplete="username" placeholder={t("Email, username, or 10-digit phone")} {...r("username")} />
        </label>
        <label className="ef-label">
          {t("Password")}
          <PasswordInput required minLength={8} autoComplete="current-password" placeholder={t("Password")} {...r("password")} />
        </label>
        <button type="button" className="ef-link ef-glass-forgot" onClick={() => go("forgot")}>{t("Forgot password?")}</button>
        {error && <p className="ef-note" data-tone="danger" role="alert">{t(error)}</p>}
        <button className="ef-btn ef-btn-primary w-full" disabled={busy}>{t(busy ? "Signing in..." : "Sign in")}</button>
      </form>
      {otp && (
        <>
          <p className="ef-glass-or"><span>{t("or")}</span></p>
          <button type="button" className="ef-btn ef-btn-secondary w-full" onClick={() => go("otp")}><Smartphone size={16} aria-hidden="true" /> {t("Login with Mobile OTP")}</button>
        </>
      )}
      {join && <p className="ef-auth-foot">{t(join[0])} <button type="button" className="ef-link" onClick={() => go("register")}>{t(join[1])}</button></p>}
    </>
  );
}

export function MobileOtp() {
  const { t } = useTranslation();
  return (
    <form onSubmit={(e) => e.preventDefault()} aria-label={t("Sign in with mobile OTP")}>
      <p className="ef-note" data-tone="info">{t("Mobile OTP is not available yet. Please sign in with your password.")}</p>
      <label className="ef-label">
        {t("Mobile number")}
        <PhoneNumberInput disabled />
      </label>
      <button className="ef-btn ef-btn-primary w-full" disabled>{t("Send code")}</button>
    </form>
  );
}
