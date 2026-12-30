// The Worker's availability, in the top bar only: what it is now, the switch, and breaks.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Coffee, Play, Wifi, WifiOff, Wrench } from "lucide-react";

const TEXT = {
  online: ["Online", "Ready to receive service requests."],
  offline: ["Offline", "Go online to receive service requests."],
  unavailable: ["On a break", "No new requests until you resume."],
  busy: ["On a job", "You can change this when the job is finished."],
};
const ICON = { online: Wifi, offline: WifiOff, unavailable: Coffee, busy: Wrench };
const BREAKS = [[0, "Until I resume"], [15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"]];
// A break that ended while this device slept for longer than this does not put the Worker online by surprise.
const LATE = 300;

/** `until` is when a timed break ends and `time` the server's clock, both in seconds. */
export default function Availability({ state, until = 0, time, onChange }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [menu, setMenu] = useState(false);
  const [, tick] = useState(0);
  const box = useRef(null);
  const ahead = useRef(0);
  const ends = useRef(0);
  const now = TEXT[state] ? state : "offline";
  useEffect(() => void (ahead.current = time - Date.now() / 1000), [time]);
  const clock = () => Date.now() / 1000 + ahead.current;
  const change = async (next, minutes) => {
    setMenu(false);
    setBusy(true);
    setError("");
    const problem = await onChange(next, minutes);
    setBusy(false);
    if (problem) setError(problem);
  };
  // The server ends a timed break by switching to offline. While EasyFIX is open, the Worker is put back online.
  useEffect(() => {
    const resume = () => {
      const over = ends.current && clock() - ends.current;
      ends.current = 0;
      if (over !== 0 && over >= 0 && over < LATE) change("online");
    };
    if (now === "unavailable") {
      ends.current = until;
      if (!until) return;
      const timer = setTimeout(resume, Math.max(0, until - clock()) * 1000 + 500);
      const minute = setInterval(() => tick((n) => n + 1), 15000);
      return () => (clearTimeout(timer), clearInterval(minute));
    }
    if (now === "offline") return resume();
    ends.current = 0;
  }, [now, until]);
  useEffect(() => {
    if (!menu) return;
    box.current.querySelector("[role=menuitem]")?.focus();
    const away = (e) => box.current?.contains(e.target) || setMenu(false);
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [menu]);
  const keys = (e) => {
    if (!menu) return;
    const all = [...box.current.querySelectorAll("[role=menuitem]")];
    const at = all.indexOf(document.activeElement);
    if (e.key === "Escape") (setMenu(false), box.current.querySelector(".ef-avail-key")?.focus());
    if (e.key === "ArrowDown" || e.key === "ArrowUp") (e.preventDefault(), all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus());
  };
  const Icon = ICON[now];
  const on = now === "online" || now === "busy";
  const left = now === "unavailable" && until ? Math.max(1, Math.ceil((until - clock()) / 60)) : 0;
  const flip = t(now === "busy" ? TEXT.busy[1] : on ? "Go offline" : "Go online");
  return (
    <div className="ef-avail" ref={box} data-state={now} role="group" aria-label={t("Availability")} onKeyDown={keys}>
      <Icon className="ef-avail-icon" size={18} aria-hidden="true" />
      <div className="ef-avail-text" role="status" title={t(TEXT[now][1])}>
        <b>{t(busy ? "Updating…" : TEXT[now][0])}</b>
        {left > 0 && <span>{t("{{n}} min left", { n: left })}</span>}
      </div>
      {now === "unavailable" ? (
        <button type="button" className="top-key ef-avail-key" disabled={busy} title={t("Resume Availability")} aria-label={t("Resume Availability")} onClick={() => change("online")}>
          <Play size={15} aria-hidden="true" /> <span>{t("Resume")}</span>
        </button>
      ) : (
        <>
          <button type="button" role="switch" className="ef-switch" aria-checked={on} aria-label={flip} title={flip} disabled={busy || now === "busy"} onClick={() => change(on ? "offline" : "online")}>
            <span aria-hidden="true" />
          </button>
          {now === "online" && (
            <button type="button" className="top-key ef-avail-key" disabled={busy} title={t("Take a Break")} aria-label={t("Take a Break")} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              <Coffee size={15} aria-hidden="true" /> <span>{t("Take a Break")}</span>
            </button>
          )}
        </>
      )}
      {menu && now === "online" && (
        <div className="ef-avail-menu" role="menu" aria-label={t("Take a Break")}>
          {BREAKS.map(([minutes, label]) => <button key={minutes} type="button" role="menuitem" onClick={() => change("unavailable", minutes)}>{t(label)}</button>)}
        </div>
      )}
      {error && <p className="ef-danger-text" role="alert">{t(error)}</p>}
    </div>
  );
}
