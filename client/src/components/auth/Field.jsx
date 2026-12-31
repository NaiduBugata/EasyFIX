import { useTranslation } from "react-i18next";

/** A labelled control with its message underneath, so every form field has the same height and spacing. */
export default function Field({ label, required, error, hint, span, children }) {
  const { t } = useTranslation();
  return (
    <div className={"ef-field-box" + (span ? " ef-span" : "")} data-invalid={error ? "" : undefined}>
      <label className="ef-label">
        <span className="ef-label-row">
          {t(label)} {required && <span className="ef-req" aria-hidden="true">*</span>}
        </span>
        {children}
      </label>
      {error ? <small className="ef-danger-text" role="alert">{t(error)}</small> : hint && <small>{t(hint)}</small>}
    </div>
  );
}
