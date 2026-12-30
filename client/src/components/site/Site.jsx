// The public website: landing page, service marketplace, service details, booking step and help. Nobody has to sign in to look around.
import { Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { update } from "../../services/app";
import { useUI } from "../../stores/ui";
import { useChoice } from "../../stores/choice";
import { asPlace, useAccount, useCatalog, useSiteSession, useWords } from "./data";
import Landing from "./Landing";
import Market from "./Market";
import Categories from "./Categories";
import { BookStep, ServicePage } from "./ServicePage";
import Help from "./Help";
import { Copyright, Footer, NavBar } from "./parts";
import { useVisit } from "./visit";
import PageTransition from "../PageTransition";
import { lazyPage } from "../../services/lazyPage";
import Boundary from "../Boundary";
import { PageLoading } from "../Loading";
import "../admin/admin.css";
import "./site.css";
import "./account.css";

const PortalApp = lazyPage(() => import("../../PortalApp"));
const RatePrompt = lazyPage(() => import("../Rating").then((m) => ({ default: m.RatePrompt })), true);
const NotificationCenter = lazyPage(() => import("../Notifications").then((m) => ({ default: m.NotificationCenter })), true);

export default function Site() {
  const { t, lang } = useWords();
  const view = useLocation();
  const visit = useVisit(view);
  const { pathname, hash } = view;
  const { error, notice } = useUI();
  const account = useAccount();
  useSiteSession(account.user);
  const customer = account.user?.role === "customer" && !account.user.mustChange;
  const { data: catalog } = useCatalog();
  const { place, choose } = useChoice();
  const ownPages = /^\/customer(\/|$)/i.test(pathname);
  // The Customer's own pages are fetched while the first page is being read.
  useEffect(() => {
    if (!customer) return;
    const timer = setTimeout(() => import("../../PortalApp").catch(() => {}), 1200);
    return () => clearTimeout(timer);
  }, [customer]);
  // A Customer who has not chosen a location sees the services of their own locality.
  const own = customer && !place && (catalog?.localities || []).find((x) => x._id === account.user.area);
  useEffect(() => {
    if (own) choose({ place: asPlace(own) });
  }, [own]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => update({ notice: "" }), 2500);
    return () => clearTimeout(timer);
  }, [notice]);
  // Staff and workers who open the installed app still land in their own portal.
  if (pathname === "/" && account.user && account.user.role !== "customer") return <Navigate replace to={"/" + account.user.slug} />;
  // Services are the Customer's first page. The landing page stays reachable through the links to its sections.
  if (pathname === "/" && !hash && customer) return <Navigate replace to="/services" />;
  return (
    <div className="site" lang={lang}>
      {notice && <p role="status" className="site-toast">{t(notice)}</p>}
      {error && (
        <button role="alert" className="site-toast" onClick={() => update({ error: "" })}>
          {t(error)} ×
        </button>
      )}
      {customer && account.state && <Suspense fallback={null}><RatePrompt d={account.state} /></Suspense>}
      <div className="site-main">
      {customer && account.state && <Boundary quiet><Suspense fallback={null}><NotificationCenter d={account.state} /></Suspense></Boundary>}
      {pathname !== "/" && <NavBar account={account} catalog={catalog} />}
      <Boundary at={pathname}>
      {ownPages ? <Suspense fallback={<div className="site-wrap site-account"><PageLoading /></div>}><PortalApp inside /></Suspense> : <PageTransition id={visit}><Routes>
        <Route path="/categories" element={<Categories account={account} />} />
        <Route path="/" element={<Landing account={account} />} />
        <Route path="/services" element={<Market account={account} />} />
        <Route path="/all-services" element={<Market account={account} />} />
        <Route path="/services/:id" element={<ServicePage account={account} />} />
        <Route path="/services/:id/book" element={<BookStep account={account} />} />
        <Route path="/help" element={<Help account={account} />} />
        <Route path="*" element={<Navigate replace to="/services" />} />
      </Routes></PageTransition>}
      </Boundary>
      {/* The full footer belongs to the landing page; every other page has the one line. */}
      {pathname === "/" ? <Footer catalog={catalog} account={customer ? account.user : null} /> : <Copyright />}
      </div>
    </div>
  );
}
