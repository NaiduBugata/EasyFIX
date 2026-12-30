// Notifications for Admin, Agent, Worker and Customer.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Bell, BellRing, CalendarCheck, FileText, History, UserRound, Wallet } from "lucide-react";
import { api } from "../services/api";
import { useUI } from "../stores/ui";
import { send } from "../services/app";
import { chime, closeStaleOffers, registerWorker, usePush } from "../services/push";
import { STARTING, alertsOn } from "./NotificationSettings";
import NotificationInbox from "./NotificationInbox";
import { CustomerBooking } from "./CustomerBookings";
import { SkillRequestWindow, toRow } from "./SkillRequests";
import { PortalBookingDialog } from "./PortalViews";
import { BookingDetails } from "./admin/AdminBookings";
import { WorkerDetails } from "./admin/AdminWorkers";
import { Dialog, Fields, Section, Status, Timeline, when } from "./admin/ui";

const CATEGORY = {
  offer: ["Job offers", BellRing],
  booking: ["Bookings", CalendarCheck],
  verification: ["Verification", BadgeCheck],
  payment: ["Payments", Wallet],
  account: ["Account", UserRound],
};
export function useText() {
  const { t, i18n } = useTranslation();
  const te = i18n.language === "te";
  const latin = i18n.language === "te-Latn";
  // Stored notices write a booking as "#573D98" and may join parts with a middle dot.
  const clean = (s) => String(s || "").replace(/#([0-9A-F]{6})\b/g, (_, id) => t("Booking ID") + ": " + id).replace(/\s*·\s*/g, ", ");
  return (x) => ({ title: clean((te && x.titleTe) || (latin && x.title ? t(x.title) : x.title)), body: clean((te && x.bodyTe) || (latin && x.body ? t(x.body) : x.body)) });
}

// Opens the record behind a notification, using only records the signed-in person already receives.
function Destination({ x, d, send, onClose }) {
  const { t } = useTranslation();
  const text = useText();
  const role = d.user.role;
  const { type, id } = x.ref || {};
  const staff = role === "admin" || role === "agent";
  const job = type === "booking" && (d.jobs || []).find((j) => j._id === id);
  if (job) {
    const tab = x.category === "payment" ? "money" : "overview";
    if (role === "customer") return <CustomerBooking j={job} d={d} onClose={onClose} initialTab={x.category === "payment" ? "payment" : "details"} />;
    return role === "admin" ? <BookingDetails j={job} d={d} send={send} onClose={onClose} initialTab={tab} /> : <PortalBookingDialog j={job} d={d} role={role} onClose={onClose} initialTab={tab} />;
  }
  const worker = staff && ["application", "verification"].includes(type) && (d.workers || []).find((w) => w._id === id);
  if (worker) return <WorkerDetails w={worker} d={d} send={send} onClose={onClose} initialTab={x.ref.tab} />;
  const skill = type === "skill" && (d.skills || []).find((r) => r._id === id);
  if (skill && role === "agent") return <SkillRequestWindow r={toRow(d, skill)} d={d} trade={(name) => name} send={send} onClose={onClose} />;

  const { title, body } = text(x);
  const self = role === "worker" && type === "verification" ? d.workers?.[0] : null;
  const history = (self?.verificationHistory || []).slice().reverse();
  return (
    <Dialog open onClose={onClose} size="md" icon={CATEGORY[x.category]?.[1] || Bell} eyebrow={t("Notification")} title={title} subtitle={when(x.at)} footer={<button type="button" className="ef-btn ef-btn-primary" onClick={onClose}>{t("Done")}</button>}>
      <Section title="Details" icon={FileText}>
        {body && <p className="mb-3">{body}</p>}
        {x.category === "offer" && <p className="ef-note mb-3">{t("This job offer is no longer available.")}</p>}
        <Fields
          columns={2}
          items={[
            ["Category", t(CATEGORY[x.category]?.[0] || "Account")],
            ["Received", when(x.at)],
            type === "locality" && ["Locality", id],
            type === "locality" && role === "agent" && ["Status", (d.assignedAreas || []).includes(id) ? t("Assigned to you") : t("Not assigned to you")],
            type === "locality" && role === "agent" && ["Assigned workers", String((d.workers || []).filter((w) => w.area === id).length)],
            skill && ["Requested profession", skill.service],
            skill && ["Request status", <Status value={skill.status} />],
            skill?.reason && ["Reason", skill.reason],
            self && ["Verification stage", <Status value={self.verified ? "Verified" : self.verificationStage || self.application} />],
            self?.remarks && ["Remarks", self.remarks],
            self?.visit && ["Site visit", when(self.visit)],
          ]}
        />
      </Section>
      {!!history.length && (
        <Section title="Verification history" icon={History}>
          <Timeline items={history.map((h, i) => ({ key: i, title: h.stage || h.status, time: when(h.at), note: h.remarks }))} />
        </Section>
      )}
    </Dialog>
  );
}

// Runs once per signed-in portal: the centre behind the bell, device sync, popup messages, sounds and clicks on browser notifications.
export function NotificationCenter({ d }) {
  const { t, i18n } = useTranslation();
  const text = useText();
  const nav = useNavigate();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { status, load } = usePush();
  const centre = useUI((s) => s.centre);
  const { update } = useUI.getState();
  const [record, setRecord] = useState(null);
  const [known] = useState(() => new Set((d.notifications || []).map((x) => x._id)));
  const me = d.user._id;
  const on = alertsOn(d.user);
  useEffect(() => {
    load(me);
  }, [me, i18n.language]);
  useEffect(() => () => update({ centre: false }), []);

  // An offer that still waits for an answer is answered on its own page.
  const show = (x) => {
    update({ centre: false });
    if (x.category === "offer" && x.open) nav("/worker/Jobs?tab=incoming");
    else setRecord(x);
  };
  // A browser notification opens its record through the same permissions as the list.
  const openById = async (id) => {
    const find = (list) => list?.find((n) => n._id === id);
    let x = find(d.notifications);
    if (!x) {
      // The click can come before this page has received the new notification.
      await client.refetchQueries({ queryKey: ["state"] });
      x = client.getQueriesData({ queryKey: ["state"] }).map(([, s]) => find(s?.notifications)).find(Boolean);
    }
    if (!x) return update({ centre: true, notice: "This notification is no longer available." });
    show(x);
    if (x.read) return;
    await api.post("/action/" + encodeURIComponent(x._id), { action: "Read", text: "" }).catch(() => {});
    client.refetchQueries({ queryKey: ["state"] });
  };
  const opener = useRef(openById);
  opener.current = openById;
  // Addresses of the earlier Notifications pages arrive here as ?notification=, with a record or with "all".
  const wanted = params.get("notification");
  useEffect(() => {
    if (!wanted) return;
    setParams((p) => (p.delete("notification"), p), { replace: true });
    if (wanted === "all") update({ centre: true });
    else opener.current(wanted);
  }, [wanted]);
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    registerWorker();
    const onMessage = (e) => {
      if (e.data?.type !== "easyfix-open") return;
      const url = new URL(e.data.url, location.origin);
      const id = url.pathname.startsWith("/" + d.user.slug + "/Notifications") && url.searchParams.get("open");
      if (id) opener.current(id);
      else nav(e.data.url);
    };
    sw.addEventListener("message", onMessage);
    sw.startMessages?.();
    return () => sw.removeEventListener("message", onMessage);
  }, [nav, d.user.role]);
  const offers = (d.offers || []).map((o) => o.job).join();
  useEffect(() => {
    if (d.user.role === "worker") closeStaleOffers(offers ? offers.split(",") : []);
  }, [offers]);
  useEffect(() => {
    const fresh = (d.notifications || []).filter((x) => !known.has(x._id));
    fresh.forEach((x) => known.add(x._id));
    const x = on && fresh.find((n) => !n.read && n.category !== "offer" && d.time - n.at < 120);
    if (!x || document.visibilityState !== "visible" || (status === "on" && !document.hasFocus())) return;
    const { title, body } = text(x);
    update({ notice: title + (body ? ". " + body : "") });
    chime();
  }, [d.notifications]);

  return (
    <>
      {on && <EnableNotifications />}
      {centre && <NotificationInbox d={d} text={text} onOpen={show} onClose={() => update({ centre: false })} />}
      {record && <Destination key={record._id} x={record} d={d} send={send} onClose={() => setRecord(null)} />}
    </>
  );
}

// Offered after signing in, until this device is registered. "Not Now" puts it off until EasyFIX is opened again.
// A browser that refused is never asked again; the centre explains how to allow it.
function EnableNotifications() {
  const { t } = useTranslation();
  const { status, later, failed, enable, postpone } = usePush();
  if (later || !["off", "starting"].includes(status)) return null;
  const starting = status === "starting";
  return createPortal(
    <section className="admin-portal-layer ef-push" role="dialog" aria-labelledby="ef-push-title" aria-describedby="ef-push-text">
      <span className="ef-stat-icon" aria-hidden="true"><BellRing size={20} /></span>
      <div>
        <h2 id="ef-push-title">{t(failed ? "Notifications are not on yet" : "Stay up to date")}</h2>
        <p id="ef-push-text">
          {t(starting ? STARTING : failed ? "This browser allows notifications, but this device could not be registered. Check your connection and try again." : "Get alerts about bookings, verification and payments, even when EasyFIX is not open in front of you.")}
        </p>
        <div className="ef-btn-row">
          <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" disabled={starting} onClick={() => enable().catch(() => {})}>{t(starting ? "Turning on…" : failed ? "Try Again" : "Enable Notifications")}</button>
          {!starting && <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" onClick={postpone}>{t("Not Now")}</button>}
        </div>
      </div>
    </section>,
    document.body,
  );
}
