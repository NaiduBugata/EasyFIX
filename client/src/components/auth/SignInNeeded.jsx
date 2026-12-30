// Shown when somebody starts something that needs an account. The form itself opens only from its button.
import { useTranslation } from "react-i18next";
import { LogIn } from "lucide-react";
import { Dialog } from "../admin/ui";
import { dropNeed, openAuth, useAuthWindow } from "../../stores/authWindow";
import "../admin/admin.css";

export default function SignInNeeded() {
  const { t } = useTranslation();
  const need = useAuthWindow((s) => s.need);
  return (
    <Dialog open size="sm" onClose={dropNeed} title={t("Sign in required")} icon={LogIn} footer={<>
      <button type="button" className="ef-btn ef-btn-secondary" onClick={dropNeed}>{t("Not now")}</button>
      <button type="button" data-autofocus className="ef-btn ef-btn-primary" onClick={() => openAuth(need)}><LogIn size={16} aria-hidden="true" /> {t("Sign In / Register")}</button>
    </>}>
      <p>{t(need.why)}</p>
    </Dialog>
  );
}
