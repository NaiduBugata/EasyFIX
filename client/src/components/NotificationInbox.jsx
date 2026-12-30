// The notification centre behind the bell: the same window in every portal, read from the server and kept in step with the bell.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellOff, CheckCheck, Mail, MailOpen, X } from "lucide-react";
import { api } from "../services/api";
import { jobTitle } from "./catalogPrice";
import { useMarker } from "./site/useMarker";
import { shortRef, when } from "./admin/ui";
import NotificationSwitch from "./NotificationSettings";

const STATES = [["", "All"], ["Unread", "Unread"], ["Read", "Read"]];
const STEP = 20;
const DAY = 86400;
const dateOf = (ts) => new Date(ts * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const timeOf = (ts) => new Date(ts * 1000).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", timeStyle: "short" });

export default function NotificationInbox({ d, text, onOpen, onClose }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const me = d.user._id;
  const [state, setState] = useState("");
  const [limit, setLimit] = useState(STEP);
  const [problem, setProblem] = useState("");
  const [leaving, setLeaving] = useState(false);
  const box = useRef(null);
  const states = useRef(null);
  // The browser's own modal window keeps the keyboard inside and gives the focus back to the bell.
  useLayoutEffect(() => {
    const node = box.current;
    node.showModal();
    return () => node.close();
  }, []);
  const marker = useMarker(states, [state, i18n.language]);
  const close = () => setLeaving(true);
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(onClose, 170);
    return () => clearTimeout(timer);
  }, [leaving]);
  const inbox = useQuery({
    queryKey: ["inbox", me, state, limit],
    queryFn: () => api.get("/notifications", { params: { ...(state && { state }), limit } }),
    placeholderData: keepPreviousData,
  });
  // A new notification, or a change made on another device, arrives with the live state.
  const signature = `${d.unread}|${(d.notifications || []).map((x) => x._id + x.read).join()}`;
  const seen = useRef(signature);
  useEffect(() => {
    if (seen.current === signature) return;
    seen.current = signature;
    client.invalidateQueries({ queryKey: ["inbox", me] });
  }, [signature]);

  const rows = inbox.data?.rows || [];
  const total = inbox.data?.total || 0;
  // Shown at once, stored on the server, then both the list and the counts are read again.
  const setRead = async (id, read) => {
    setProblem("");
    const touch = (list) => (list || []).map((x) => (id === "self" || x._id === id ? { ...x, read } : x));
    client.setQueriesData({ queryKey: ["inbox", me] }, (old) => old && { ...old, rows: touch(old.rows) });
    client.setQueriesData({ queryKey: ["state"] }, (old) => old && { ...old, notifications: touch(old.notifications), unread: id === "self" ? 0 : Math.max(0, old.unread + (read ? -1 : 1)) });
    try {
      await api.post("/action/" + encodeURIComponent(id), { action: read ? "Read" : "Unread", text: "" });
    } catch {
      setProblem("The change could not be saved. Check your connection and try again.");
    }
    client.refetchQueries({ queryKey: ["state"] });
    client.invalidateQueries({ queryKey: ["inbox", me] });
  };
  const openRow = (x) => {
    if (!x.read) setRead(x._id, true);
    onOpen(x);
  };

  const today = dateOf(d.time), yesterday = dateOf(d.time - DAY), week = dateOf(d.time - 6 * DAY);
  const groups = [];
  for (const x of rows) {
    const date = dateOf(x.at);
    const name = date >= today ? "Today" : date === yesterday ? "Yesterday" : date >= week ? "This Week" : "Earlier";
    if (groups.at(-1)?.name !== name) groups.push({ name, items: [] });
    groups.at(-1).items.push(x);
  }

  const content = (
      <div className="centre">
        <header>
          <h2 id="centre-title">{t("Notifications")}</h2>
          {d.unread > 0 && <span className="inbox-count">{d.unread} {t("unread")}</span>}
          <button type="button" className="ef-icon-btn" aria-label={t("Close")} onClick={close}><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="centre-tools">
          <div className="seg" ref={states} role="group" aria-label={t("Read state")}>
            <i style={marker} aria-hidden="true" />
            {STATES.map(([k, label]) => <button key={label} type="button" aria-pressed={state === k} onClick={() => (setState(k), setLimit(STEP))}>{t(label)}</button>)}
          </div>
          <button type="button" className="inbox-mark" disabled={!d.unread} onClick={() => setRead("self", true)}><CheckCheck size={16} aria-hidden="true" /> {t("Mark all as read")}</button>
        </div>
        <div className="inbox" key={state}>
          {problem && <p className="ef-note" data-tone="danger" role="alert">{t(problem)}</p>}
          {!inbox.data ? (
            inbox.isError ? (
              <div className="inbox-empty" role="alert">
                <BellOff size={26} aria-hidden="true" />
                <b>{t("Notifications could not be loaded.")}</b>
                <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => inbox.refetch()}>{t("Retry")}</button>
              </div>
            ) : (
              <div className="inbox-wait" role="status" aria-label={t("Loading…")}>{[0, 1, 2, 3].map((i) => <i key={i} />)}</div>
            )
          ) : !rows.length ? (
            <div className="inbox-empty" role="status">
              <MailOpen size={26} aria-hidden="true" />
              <b>{t(state === "Unread" ? "You have read everything" : state === "Read" ? "No read notifications" : "No notifications yet")}</b>
              {!state && <span>{t(d.user.role === "customer" ? "News about your bookings will appear here." : "New updates will appear here.")}</span>}
            </div>
          ) : (
            groups.map((g) => (
              <section key={g.name} aria-label={t(g.name)}>
                <h3>{t(g.name)}</h3>
                <ul>
                  {g.items.map((x) => {
                    const { title, body } = text(x);
                    const Icon = x.read ? MailOpen : Mail;
                    const job = x.ref?.type === "booking" && (d.jobs || []).find((j) => j._id === x.ref.id);
                    const ref = x.ref?.type === "booking" ? shortRef(x.ref.id) : "";
                    const service = job ? jobTitle(job) : "";
                    // The text often repeats the service and the booking number, which have their own places.
                    const rest = ref ? body.replace(new RegExp(",?\\s*" + t("Booking ID") + ": " + ref), "") : body;
                    const more = service && rest.replace(service, "").replace(/[\s,.]/g, "") === "" ? "" : rest;
                    return (
                      <li key={x._id} data-unread={x.read ? undefined : ""}>
                        <button type="button" className="inbox-open" onClick={() => openRow(x)}>
                          <span className="inbox-icon"><Icon size={18} role="img" aria-label={t(x.read ? "Read" : "Unread")} /></span>
                          <span className="inbox-text">
                            <b>{title}</b>
                            {more && <span>{more}</span>}
                            {(service || ref) && <small>{service && <span>{service}</span>}{ref && <span>{t("Booking ID")}: {ref}</span>}</small>}
                          </span>
                        </button>
                        <div className="inbox-foot">
                          <time dateTime={new Date(x.at * 1000).toISOString()}>{g.name === "Today" || g.name === "Yesterday" ? timeOf(x.at) : when(x.at)}</time>
                          <button type="button" className="inbox-mark" aria-label={t(x.read ? "Mark as unread" : "Mark as read") + ": " + title} onClick={() => setRead(x._id, !x.read)}>{t(x.read ? "Mark as unread" : "Mark as read")}</button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
          {rows.length < total && limit < 500 && (
            <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={inbox.isFetching} onClick={() => setLimit(Math.min(500, limit + STEP))}>{t("Load earlier")}</button>
          )}
        </div>
        <NotificationSwitch user={d.user} />
      </div>
  );
  return (
    <dialog
      ref={box}
      className="admin-portal-layer portal ef-centre"
      data-leaving={leaving || undefined}
      aria-labelledby="centre-title"
      onCancel={(e) => (e.preventDefault(), close())}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      {content}
    </dialog>
  );
}
