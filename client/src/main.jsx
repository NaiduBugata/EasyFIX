// The public website and the four portals. Each half is loaded only when one of its addresses is opened.
import { Suspense, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, useLocation } from "react-router-dom";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { client } from "./services/app";
import { SESSION } from "./services/session";
import { api } from "./services/api";
import { lazyPage } from "./services/lazyPage";
import Boundary from "./components/Boundary";
import { AppLoading } from "./components/Loading";
import { askSignIn, useAuthWindow } from "./stores/authWindow";
import "./locales";
import "./style.css";

const site = () => import("./components/site/Site");
const portal = () => import("./PortalApp");
const Site = lazyPage(site);
const PortalApp = lazyPage(portal);
const PUBLIC = /^\/((services|all-services|categories|help)(\/|$)|$)/;
// What this address needs is fetched side by side, not one after the other.
if (location.pathname !== "/app-preview") (PUBLIC.test(location.pathname) || /^\/customer(\/|$)/i.test(location.pathname) ? site : portal)().catch(() => {});
if (!PUBLIC.test(location.pathname)) client.prefetchQuery({ queryKey: ["catalog"], queryFn: () => api.get("/catalog") });
const AuthWindow = lazyPage(() => import("./components/auth/AuthWindow"));
const SignInNeeded = lazyPage(() => import("./components/auth/SignInNeeded"));
// The phone on the landing page shows the Customer portal itself, in a frame of its own (components/site/PhonePreview.jsx).
const PREVIEW = location.pathname === "/app-preview";
const Preview = lazyPage(() => import("./components/site/Preview"));

// The Customer's sign-in address is the landing page. Coming from a page that needs an account, it says so over the services.
function CustomerDoor({ state }) {
  const from = typeof state?.from === "string" ? state.from : "";
  const booking = from.match(/^(\/services\/[^/?]+)\/book$/)?.[1];
  useEffect(() => {
    if (from) askSignIn({ why: state.why || "Sign in to continue.", next: from });
  }, []);
  return <Navigate replace to={booking || (/^\/(all-)?services/.test(from) ? from : from ? "/services" : "/")} />;
}

function App() {
  const { pathname, hash, state } = useLocation();
  const session = useQuery(SESSION);
  const asking = useAuthWindow((s) => Boolean(s.view));
  const needed = useAuthWindow((s) => Boolean(s.need));
  const customer = pathname.match(/^\/customer\/(login|register)\/?$/)?.[1];
  // A signed-in Customer has one layout for the marketplace and for their own pages, so its sidebar and top bar stay in place.
  const open = !hash.includes("activate=") && (PUBLIC.test(pathname) || (/^\/customer(\/|$)/i.test(pathname) && !customer && session.data?.authenticated));
  const page = customer && !hash.includes("activate=") && !session.data?.authenticated
    ? session.isPending ? <AppLoading /> : <CustomerDoor state={state} />
    : open ? <Site /> : <PortalApp />;
  return (
    <>
      <Boundary at={pathname}><Suspense fallback={<AppLoading />}>{page}</Suspense></Boundary>
      {asking && <Boundary quiet at={pathname}><Suspense fallback={null}><AuthWindow /></Suspense></Boundary>}
      {needed && <Boundary quiet at={pathname}><Suspense fallback={null}><SignInNeeded /></Suspense></Boundary>}
    </>
  );
}

createRoot(document.getElementById("root")).render(
  <QueryClientProvider client={client}>
    {PREVIEW ? <Suspense fallback={null}><Preview /></Suspense> : <BrowserRouter>
      <App />
    </BrowserRouter>}
  </QueryClientProvider>,
);
