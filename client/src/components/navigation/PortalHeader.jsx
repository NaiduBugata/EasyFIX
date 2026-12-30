// The signed-in top bar of the Worker, Agent, Admin and Super Admin: what differs between them is set here.
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Activity, ChartColumn, HardHat, LifeBuoy, ListChecks, ScrollText, UserCog, Wallet } from "lucide-react";
import { activeEntry, destinationsOf, linkTo, navigationOf } from "../../portals/admin/navigation";
import { adminBase } from "../../services/portal";
import { jobTitle } from "../catalogPrice";
import PlacePicker from "../super/PlacePicker";
import ProfileMenu from "../ProfileMenu";
import { shortRef } from "../admin/ui";
import { tabOf } from "../worker/WorkerJobs";
import { agentTasks } from "../admin/AgentTasks";
import { callName } from "../admin/callName";
import { nameOf, pathOf } from "./pages";
import TopBar, { BellButton, SearchField } from "./TopBar";

// What each role reaches from its picture, besides its profile.
const SHORTCUTS = {
  "super-admin": [["Administrators", UserCog], ["Monitoring", Activity, "System Monitoring"]],
  admin: [["Reports", ChartColumn], ["Audit", ScrollText, "Audit Log"]],
  agent: [["Applications", ListChecks], ["Workers", HardHat]],
  worker: [["Earnings", Wallet], ["Help", LifeBuoy, "Help & Support"]],
};
const SEARCH = {
  "super-admin": "Search people, bookings and sections",
  admin: "Search people, bookings and sections",
  agent: "Search workers, applications and sections",
  worker: "Search bookings and sections",
};
const has = (term, ...fields) => fields.filter(Boolean).join(" ").toLowerCase().includes(term);

/** Everything found is in what the server sent this person, so it never goes beyond their role and locations. */
function useResults({ term, d, base, pages }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  return useMemo(() => {
    if (!term) return [];
    const some = (rows, max, match, make) => (rows || []).filter(match).slice(0, max).map(make);
    const to = (path) => () => nav(base + path);
    const jobs = (path) => some(d.jobs, 5, (j) => has(term, j._id, j.service, j.serviceName, j.area, j.status, t(j.status || ""), j.customerName, j.workerName), (j) => ({ key: "j" + j._id, label: jobTitle(j), hint: t("Booking ID") + ": " + shortRef(j._id), go: to(path(j)) }));
    const workers = some(d.workers, 5, (w) => has(term, w.name, w.phone, w.username, w.area, w.requested, ...(w.skills || [])), (w) => ({ key: "w" + w._id, label: w.name, hint: t("Worker"), go: to("/Workers#worker-" + encodeURIComponent(w._id)) }));
    if (d.user.role === "admin") {
      const people = (role, page, hint) => some(d.accounts, 4, (x) => x.role === role && has(term, x.name, x.phone, x.username, x.email), (x) => ({ key: role + x._id, label: x.name || x.username, hint: t(hint), go: to("/" + page + "#" + role + "-" + encodeURIComponent(x._id)) }));
      const sections = some(destinationsOf(d.user), 4, (x) => has(term, x.label, x.group, x.page, t(x.label)), (x) => ({ key: "p" + x.group + x.label, label: t(x.label), hint: t(x.group || "Section"), go: () => nav(linkTo(x)) }));
      return [...sections, ...workers, ...people("agent", "Agents", "Agent"), ...people("customer", "Customers", "Customer"), ...jobs((j) => "/Bookings#booking-" + encodeURIComponent(j._id))].slice(0, 14);
    }
    const sections = some(pages, 4, (p) => has(term, p, nameOf(base, p), t(nameOf(base, p))), (p) => ({ key: "p" + p, label: t(nameOf(base, p)), hint: t("Section"), go: () => nav(pathOf(base, pages, p)) }));
    if (d.user.role === "agent") {
      const tasks = some(agentTasks(d), 5, (x) => has(term, x.w.name, x.title, t(x.title), x.service), (x) => ({ key: "t" + x.id, label: x.w.name, hint: t(x.title), go: to("/Applications?show=" + x.kind) }));
      return [...workers, ...tasks, ...sections];
    }
    return [...jobs((j) => "/Jobs?tab=" + tabOf(j) + "#booking-" + encodeURIComponent(j._id)), ...sections];
  }, [term, d, base, pages, t]);
}

/** The signed-in bar of the Worker, Agent, Admin and Super Admin. */
export function PortalHeader({ page, pages, portalBase, roleLabel, d, sidebar, onSignOut, lead, back }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const slug = portalBase.slice(1);
  const results = useResults({ term: q.trim().toLowerCase(), d, base: portalBase, pages });
  useEffect(() => setQ(""), [page]);
  return (
    <TopBar
      className="ef-header"
      drawer={sidebar}
      back={back}
      lead={slug === "agent" ? <p className="top-hello">{t("Welcome back, {{name}}!", { name: callName(d.user?.name) })}</p> : lead}
      search={<SearchField value={q} onChange={setQ} label={t(SEARCH[slug])} results={results} />}
    >
      <BellButton unread={d.unread} />
      <ProfileMenu user={d.user} roleLabel={roleLabel} links={SHORTCUTS[slug]} onSignOut={onSignOut} />
    </TopBar>
  );
}

export function AdminHeader(props) {
  const { t } = useTranslation();
  const { search } = useLocation();
  const { d, page } = props;
  // Back is there only on a page that the sidebar does not lead to.
  const inside = page === "Profile" || activeEntry(navigationOf(d.user), page, search);
  const places = d.user.super ? (d.areas || []).map((x) => ({ id: x.lid, name: x._id })) : d.myLocations;
  return <PortalHeader {...props} portalBase={adminBase()} roleLabel={t(d.user.super ? "Super Admin" : "Administrator")} back={inside ? undefined : adminBase()} lead={<PlacePicker places={places} all={d.user.super ? "All Locations" : "All Assigned Locations"} />} />;
}
