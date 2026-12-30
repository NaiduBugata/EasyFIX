// The one notification control of every portal. It belongs to the account, and the server follows it for every device.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { BellOff, BellRing } from "lucide-react";
import { api } from "../services/api";
import { closeAll, usePush } from "../services/push";

export const STARTING = "Turning on notifications. The first time can take a minute or more. Keep this page open.";
const HELP = {
  starting: STARTING,
  blocked: "Notifications are blocked for EasyFIX in this browser. Select the icon beside the address bar, open Site settings, set Notifications to Allow, then reload this page.",
  unsupported: "This browser does not support push notifications. On iPhone or iPad, first add EasyFIX to the Home Screen.",
  insecure: "Browser notifications need a secure address. Open EasyFIX through HTTPS, or on this computer through localhost.",
  unconfigured: "Alerts appear while EasyFIX is open.",
  off: "Alerts appear only while EasyFIX is open in this browser.",
};
export const alertsOn = (user) => user?.notificationPrefs?.enabled !== false;

export default function NotificationSwitch({ user }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { status, enable } = usePush();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const on = alertsOn(user);
  const run = async (work) => {
    setBusy(true);
    setProblem(false);
    try {
      await work();
    } catch {
      setProblem(true);
    } finally {
      setBusy(false);
    }
  };
  const save = async (enabled) => {
    await api.post("/push/preferences", { enabled });
    if (!enabled) closeAll().catch(() => {});
    await client.refetchQueries({ queryKey: ["state"] });
  };
  // The browser is asked in the click itself, and only when it has not been answered before.
  const turnOn = () => {
    const asked = status === "off" ? enable() : null;
    return run(() => Promise.all([save(true), asked]));
  };
  const hint = on
    ? HELP[status] || "You receive all updates about your work and account."
    : user.role === "worker"
      ? "Alerts and sounds are off. Job requests still appear with their countdown while EasyFIX is open."
      : "Alerts and sounds are off. New updates are still listed here.";
  const Icon = on ? BellRing : BellOff;
  return (
    <div className="centre-switch" data-on={on || undefined}>
      <Icon size={18} aria-hidden="true" />
      <p role="status">
        {t(problem ? "Notifications could not be updated. Check your connection and try again." : user.role === "customer" && on && !HELP[status] ? "You receive all updates about your bookings and account." : hint)}
        {on && status === "off" && <button type="button" className="ef-link" disabled={busy} onClick={() => run(enable)}>{t("Allow in this browser")}</button>}
      </p>
      <button type="button" className={"ef-btn ef-btn-sm " + (on ? "ef-btn-secondary" : "ef-btn-primary")} disabled={busy} onClick={() => (on ? run(() => save(false)) : turnOn())}>{t(on ? "Disable Notifications" : "Enable Notifications")}</button>
    </div>
  );
}
