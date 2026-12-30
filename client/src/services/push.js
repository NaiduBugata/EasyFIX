// Browser notifications for this device: one service worker, one subscription, and the choice each account made here.
import { create } from "zustand";
import { api } from "./api";
import { workerFile } from "./server";

const choiceKey = (user) => "easyfix.push." + user;
const readChoice = (user) => {
  try {
    return localStorage.getItem(choiceKey(user)) || "";
  } catch {
    return "";
  }
};
// "Not Now" lasts until EasyFIX is opened afresh, which the browser's session storage follows.
const laterKey = (user) => "easyfix.push.later." + user;
const isLater = (user) => {
  try {
    return sessionStorage.getItem(laterKey(user)) === "1";
  } catch {
    return false;
  }
};
const lang = () => localStorage.lang || "en";
const available = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const permission = () => (available() ? Notification.permission : "unsupported");
const sameKey = (sub, key) => {
  const raw = sub.options?.applicationServerKey;
  if (!raw) return true;
  return btoa(String.fromCharCode(...new Uint8Array(raw))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") === key.replace(/=+$/, "");
};

let registration;
export function registerWorker() {
  if (!available()) return Promise.resolve(null);
  registration ??= navigator.serviceWorker.register(workerFile, { scope: "/", updateViaCache: "none" }).catch(() => {
    registration = undefined;
    return null;
  });
  return registration;
}
const subscription = async () => (await registerWorker())?.pushManager.getSubscription() ?? null;

async function subscribe(key) {
  await registerWorker();
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with an earlier server key can never receive messages again.
  if (sub && !sameKey(sub, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = sub.toJSON();
  try {
    await api.post("/push", { endpoint, keys, lang: lang() });
  } catch (e) {
    // A server from before the third language accepts only the other two.
    if (e.response?.status !== 422 || lang() !== "te-Latn") throw e;
    await api.post("/push", { endpoint, keys, lang: "en" });
  }
}

// status: loading | starting | unsupported | insecure | unconfigured | off | on | blocked
export const usePush = create((set, get) => ({
  user: null,
  key: null,
  status: "loading",
  choice: "",
  devices: 0,
  later: false,
  failed: false, // allowed in the browser, but this device could not be registered

  // Runs after sign-in. It never asks for permission; it only renews a device this account already turned on.
  load: async (user) => {
    set({ user, choice: readChoice(user), later: isLater(user), failed: false, status: get().user === user && get().status === "on" ? "on" : "loading" });
    if (!window.isSecureContext) return set({ status: "insecure" });
    if (!available()) return set({ status: "unsupported" });
    try {
      const { key, devices } = await api.get("/push");
      if (get().user !== user) return;
      set({ key, devices: devices.length });
      if (!key) return set({ status: "unconfigured" });
      if (permission() === "denied") return set({ status: "blocked" });
      if (permission() === "granted" && readChoice(user) === "on") {
        await subscribe(key);
        if (get().user === user) set({ status: "on", devices: Math.max(1, devices.length) });
      } else set({ status: "off" });
    } catch {
      if (get().user === user) set({ status: "off", failed: permission() === "granted" && readChoice(user) === "on" });
    }
  },

  postpone: () => {
    try {
      sessionStorage.setItem(laterKey(get().user), "1");
    } catch {}
    set({ later: true });
  },

  choose: (choice) => {
    try {
      localStorage.setItem(choiceKey(get().user), choice);
    } catch {}
    set({ choice });
  },

  // Called only from a click.
  enable: async () => {
    const { key, choose, user } = get();
    const answer = await Notification.requestPermission();
    if (answer !== "granted") {
      set({ status: answer === "denied" ? "blocked" : "off" });
      return answer;
    }
    // The first subscription of a browser profile can take a minute or more.
    set({ status: "starting", failed: false });
    try {
      await Promise.race([subscribe(key), new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 120000))]);
      choose("on");
      const { devices } = await api.get("/push");
      if (get().user === user) set({ status: "on", devices: devices.length });
      return "granted";
    } catch (e) {
      if (get().user === user) set({ status: "off", failed: true });
      throw e;
    }
  },

  test: async () => {
    const sub = await subscription();
    await api.post("/push/test", { endpoint: sub?.endpoint || "" });
  },
}));

// Closes job offers on this device that are no longer open for the signed-in worker.
export async function closeStaleOffers(jobs) {
  if (!available() || Notification.permission !== "granted") return;
  const shown = (await (await registerWorker())?.getNotifications()) || [];
  for (const n of shown) if (n.tag.startsWith("offer:") && n.requireInteraction && !jobs.includes(n.tag.slice(6))) n.close();
}
export async function closeAll() {
  if (!available()) return;
  for (const n of (await (await registerWorker())?.getNotifications()) || []) n.close();
}

let audio;
export function chime() {
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state !== "running") return void audio.resume().catch(() => {});
    const osc = audio.createOscillator(), gain = audio.createGain();
    osc.frequency.value = 620;
    gain.gain.value = 0.03;
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.18);
  } catch {}
}
