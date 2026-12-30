import { jobTitle } from "./catalogPrice";
import { useEffect, useRef } from "react";
import { usePush } from "../services/push";

// Audible alarm for job offers, following the notification control. Browsers allow sound only after the first click on the page.
const context = () => new (window.AudioContext || window.webkitAudioContext)();
export default function Alerts({ offers, brand, on: enabled }) {
  const audio = useRef(null);
  const push = usePush((s) => s.status === "on");
  const id = offers[0]?._id;
  useEffect(() => {
    if (!enabled) return;
    const unlock = () => {
      audio.current ??= context();
      audio.current.resume().catch(() => {});
    };
    document.addEventListener("pointerdown", unlock);
    document.addEventListener("keydown", unlock);
    return () => {
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
    };
  }, [enabled]);
  useEffect(() => {
    if (!id || !enabled) return;
    let notification;
    // With browser push on, the push notification already announces this offer.
    if (!push && window.Notification?.permission === "granted") {
      try {
        notification = new Notification(brand.name, {
          body: jobTitle(offers[0]) + ", " + offers[0].area + " (#" + offers[0].job.slice(-6) + ")",
          tag: id,
          icon: brand.icons[0].src,
        });
      } catch {}
    }
    function ring() {
      try {
        const ctx = (audio.current ??= context());
        if (ctx.state === "suspended") {
          return void ctx.resume().catch(() => {});
        }
        const osc = ctx.createOscillator(),
          gain = ctx.createGain();
        osc.frequency.value = 720;
        gain.gain.value = 0.04;
        osc.connect(gain).connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.25);
      } catch {}
    }
    ring();
    const timer = setInterval(ring, 3000);
    return () => {
      clearInterval(timer);
      notification?.close();
    };
  }, [id, enabled, push]);
  return null;
}
