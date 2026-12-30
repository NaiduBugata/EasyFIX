// Signed-out pages. Each portal has its own address; the role is never a choice.
import { useEffect } from "react";
import { Navigate, useParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { UserCog } from "lucide-react";
import PasswordInput from "../PasswordInput";
import { PORTALS, loginPath, rememberPortal, send, signedOutByChoice } from "../../services/app";
import { Brand } from "../navigation/PublicNav";
import PortalAuth from "./PortalAuth";
import { Copyright } from "../site/parts";
import "../admin/admin.css";
import "../site/site.css";
import "./auth.css";

export function AuthFrame({ size, children }) {
  return (
    <main className="admin-portal-layer ef-auth">
      <header className="ef-auth-top">
        <Brand />
      </header>
      <div className="ef-panel ef-auth-card" data-size={size}>
        {children}
      </div>
      <Copyright />
    </main>
  );
}

export function AuthHead({ icon: Icon, title, text }) {
  const { t } = useTranslation();
  return (
    <div className="ef-auth-head">
      <span className="ef-stat-icon flex-none" aria-hidden="true">
        <Icon size={20} />
      </span>
      <div className="min-w-0">
        <h1>{t(title)}</h1>
        <p className="ef-muted">{t(text)}</p>
      </div>
    </div>
  );
}

function Activate({ token }) {
  const { t } = useTranslation();
  const { register: r, handleSubmit } = useForm();
  return (
    <AuthFrame>
      <AuthHead icon={UserCog} title="Activate your agent account" text="Choose the password you will sign in with." />
      <form onSubmit={handleSubmit(({ password }) => send("activate", { token, password }, () => location.replace(loginPath("agent"))))}>
        <PasswordInput required minLength={12} autoComplete="new-password" placeholder={t("Choose password")} {...r("password")} />
        <button className="ef-btn ef-btn-primary w-full">{t("Activate account")}</button>
      </form>
    </AuthFrame>
  );
}

export default function AuthPage({ unavailable }) {
  const { portal, page } = useParams();
  const known = PORTALS.includes(portal);
  useEffect(() => {
    if (known) rememberPortal(portal);
  }, [portal]);
  const token = new URLSearchParams(location.hash.slice(1)).get("activate");
  if (token) return <Activate token={token} />;
  if (!known) return <Navigate replace to={loginPath()} />;
  if (page !== "login" && !(page === "register" && portal === "worker")) return <Navigate replace to={loginPath(portal)} state={page && page !== "register" && !signedOutByChoice() ? { from: location.pathname + location.search + location.hash } : undefined} />;
  // Customers sign in over the page they are on; only Workers register here.
  if (portal === "customer") return <Navigate replace to="/" />;
  return <PortalAuth key={portal} portal={portal} unavailable={unavailable} />;
}
