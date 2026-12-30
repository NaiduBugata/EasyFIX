// The sign-in window of all five portals: signing in, registering and recovering an account, over the page it was opened from.
// stores/authWindow.js decides when it is there; this file draws it.
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
import { Confirm, Dialog } from "../admin/ui";
import { api } from "../../services/api";
import { client, rememberPortal } from "../../services/app";
import { lazyPage } from "../../services/lazyPage";
import { dismissAuth, finishAuth, guardAuth, splitAuth, useAuthWindow } from "../../stores/authWindow";
import CustomerRegister from "./CustomerRegister";
import { MobileOtp, PanelHead, SignIn, usePanelTurn } from "./panel";
import { PORTAL } from "./portals";
import "../admin/admin.css";
import "./auth.css";

const WorkerRegister = lazyPage(() => import("./WorkerRegister"));
const HEAD = { forgot: ["Forgot your password?", "We help you get back into your account."], otp: ["Sign in with mobile OTP", "A one-time code instead of a password."] };
const Wait = () => <div className="animate-pulse bg-mist h-48" />;

/** Everything on the page is out of reach except its navbar, so another part of the website is one click away. */
function quiet() {
  const root = document.getElementById("root");
  const bar = [...root.querySelectorAll("[data-live-nav]")].find((x) => x.getBoundingClientRect().bottom > 0);
  const still = [];
  if (!bar) still.push(root);
  for (let x = bar; x && x !== root; x = x.parentElement) still.push(...[...x.parentElement.children].filter((y) => y !== x && !y.inert));
  still.forEach((x) => (x.inert = true));
  if (bar) bar.dataset.beside = "";
  return () => {
    still.forEach((x) => (x.inert = false));
    if (bar) delete bar.dataset.beside;
  };
}

function Registration({ onBegun, onDone }) {
  const { t } = useTranslation();
  const catalog = useQuery({ queryKey: ["catalog"], queryFn: () => api.get("/catalog"), staleTime: 30000 });
  if (catalog.data) return <Suspense fallback={<Wait />}><WorkerRegister catalog={catalog.data} onBegun={onBegun} onDone={onDone} /></Suspense>;
  return catalog.isError ? <p className="ef-note" data-tone="danger" role="alert">{t("Service data unavailable.")} <button type="button" className="underline" onClick={() => catalog.refetch()}>{t("Retry")}</button></p> : <Wait />;
}

export default function AuthWindow() {
  const { t, i18n } = useTranslation();
  const { portal, view, next, leaving } = useAuthWindow();
  const p = PORTAL[portal];
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [shown, setShown] = useState({ view });
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [ask, setAsk] = useState(null);
  const [begun, setBegun] = useState(false);
  // At the top of the landing page and on a portal's own page the window stands beside the words, elsewhere in the middle.
  const [split] = useState(() => Boolean(document.querySelector(".site-hero")) && scrollY < innerHeight / 4);
  const [bar] = useState(() => innerWidth > document.documentElement.clientWidth);
  const [glass, measure] = usePanelTurn(shown, split ? 780 : 420);
  const started = useRef(true);
  const turn = (to) => {
    measure();
    if (split) splitAuth(to);
    setBegun(false);
    setShown({ view: to });
  };
  const go = (to) => (begun ? setAsk(() => () => (setNote(""), turn(to))) : (setNote(""), turn(to)));
  useEffect(() => {
    guardAuth(begun ? (then) => setAsk(() => then) : null);
  }, [begun]);
  useLayoutEffect(() => {
    rememberPortal(portal);
    started.current = true;
    setShown({ view });
    if (split) splitAuth(view);
  }, [portal, view]);
  useLayoutEffect(() => {
    if (leaving) return void (document.body.style.overflow = "");
    const page = document.documentElement.style;
    // The page keeps its width when its scrollbar goes, so nothing on it jumps.
    if (split && bar) (page.scrollbarGutter = "stable"), (page.backgroundColor = "#242438");
    document.body.style.overflow = "hidden";
    const release = quiet();
    // Whatever is chosen in the navbar closes the window first and then happens, with one click.
    const onClick = (e) => {
      const el = e.target.closest?.("a, button, input");
      if (!el?.closest("[data-live-nav]") || el.closest(".site-language, .site-signin") || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      dismissAuth(() => (el.matches("input") ? el.focus() : el.click()));
    };
    document.addEventListener("click", onClick, true);
    return () => {
      page.scrollbarGutter = page.backgroundColor = "";
      release();
      document.removeEventListener("click", onClick, true);
    };
  }, [leaving]);
  // Signing in anywhere in the window ends the same way.
  useEffect(() => {
    if (leaving) return;
    const done = () => {
      const user = client.getQueryData(["session"])?.authenticated && client.getQueryData(["state"])?.user;
      if (!user || !started.current) return;
      started.current = false;
      // A portal's sign-in address and the landing page lead on by themselves.
      if (portal !== "customer") return finishAuth(null, true);
      const to = user.mustChange ? "/customer/Bookings" : next || (pathname === "/" ? "/services" : "");
      finishAuth(to && to !== pathname ? () => nav(to, { replace: true }) : null);
    };
    done();
    return client.getQueryCache().subscribe(done);
  }, [portal, next, pathname, leaving]);
  const [title, text] = HEAD[shown.view] || p[shown.view];
  const created = (username, words) => (setName(username), turn("login"), setNote(words));
  return (
    <>
      <Dialog open beside leaving={leaving} size="auth" scene={split ? "split" : undefined} onClose={() => dismissAuth()} label={t(title)} header={<PanelHead title={title} />}>
        <div className="ef-glass" ref={glass} key={shown.view} data-view={shown.view} lang={i18n.language}>
          <p className="ef-glass-text">
            {t(text)}
            {shown.view === "register" && portal === "worker" && <> {t("Already registered?")} <button type="button" className="ef-link" onClick={() => go("login")}>{t("Sign in")}</button></>}
          </p>
          {shown.view === "login" && (
            <SignIn portal={portal} title={title} username={name} note={note} noteTone="success" go={go} otp={Boolean(p.join)} join={p.join}>
              {!p.join && <p className="ef-note" data-tone="info">{t("Authorized EasyFIX personnel only. Sign-in attempts are recorded.")}</p>}
            </SignIn>
          )}
          {shown.view === "register" && portal === "customer" && <CustomerRegister onSignIn={() => go("login")} onDone={(username) => created(username, "Account created. Sign in to continue.")} />}
          {shown.view === "register" && portal === "worker" && <Registration onBegun={setBegun} onDone={(username) => created(username, "Account created. Sign in to follow your verification.")} />}
          {shown.view === "forgot" && <p className="ef-note" data-tone="info">{t(p.help || "Contact support for identity verification and a temporary password.")}</p>}
          {shown.view === "otp" && <MobileOtp />}
          {["forgot", "otp"].includes(shown.view) && <button type="button" className="ef-link ef-glass-back" onClick={() => go("login")}><ArrowLeft size={15} aria-hidden="true" /> {t("Back to sign in")}</button>}
          {shown.view === "login" && <button type="button" className="ef-link ef-glass-home" onClick={() => dismissAuth(() => /^\/[^/]+\/(login|register)/.test(pathname) && nav("/"))}><ArrowLeft size={15} aria-hidden="true" /> {t("Back to EasyFIX website")}</button>}
        </div>
      </Dialog>
      <Confirm open={Boolean(ask)} onClose={() => setAsk(null)} title={t("Leave registration?")} message={t("What you have entered will be cleared. It is never stored in this browser.")} confirmLabel={t("Leave")} onConfirm={() => (setBegun(false), guardAuth(null), ask())} />
    </>
  );
}
