// My Profile: each of the Customer's own pages is one of its tabs and keeps its own address. It stands inside the marketplace's layout (Site.jsx).
import { useRef } from "react";
import { Link } from "react-router-dom";
import { CalendarCheck, CircleUserRound, MapPinned } from "lucide-react";
import { ACCOUNT_LINKS } from "./parts";
import { useWords } from "./data";
import { useMarker } from "./useMarker";
import PageTransition from "../PageTransition";
import "../admin/admin.css";
import "./site.css";
import "./account.css";

const TABS = [
  ["Profile", CircleUserRound],
  ["Bookings", CalendarCheck, "My Bookings"],
  ["Addresses", MapPinned, "Saved Addresses"],
  ...ACCOUNT_LINKS,
];
// Older addresses that show the bookings too.
const SAME = { Scheduled: "Bookings", History: "Bookings" };

function Tabs({ page }) {
  const { t, lang } = useWords();
  const list = useRef(null);
  const marker = useMarker(list, [page, lang]);
  const here = SAME[page] || page;
  return (
    <div className="acc-tabs-box">
      <nav className="acc-tabs" ref={list} aria-label={t("My Profile")}>
      <i style={marker} aria-hidden="true" />
      {TABS.map(([to, Icon, label = to]) => (
        <Link key={to} to={"/customer/" + to} aria-current={to === here ? "page" : undefined}>
          <Icon size={16} aria-hidden="true" /> <span>{t(label)}</span>
        </Link>
      ))}
      </nav>
    </div>
  );
}

export default function CustomerFrame({ page, children }) {
  return (
    <div className="site-wrap site-account">
      <Tabs page={page} />
      <PageTransition key={page} id={page} className="admin-portal">{children}</PageTransition>
    </div>
  );
}
