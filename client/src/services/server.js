// Where the backend is. Without settings it has the address of the website itself, which is also how development works.
// VITE_API_URL is for a backend with an address of its own, for example https://api.easyfix.example.
const API = (import.meta.env.VITE_API_URL || "").trim().replace(/\/+$/, "");
const LIVE = (import.meta.env.VITE_WS_URL || API || location.origin).trim().replace(/\/+$/, "").replace(/^http/, "ws");

export const apiUrl = (path) => API + "/api" + path;
export const liveUrl = () => LIVE + "/api/live";
/** The sign-in cookies stay with the website, so a live connection to another address needs a short-lived ticket. */
export const liveElsewhere = new URL(LIVE).host !== location.host;
/** "polling" is for a testing server without permanent processes (EASYFIX_BACKGROUND=requests): pages ask for news themselves. */
export const polling = import.meta.env.VITE_LIVE_UPDATES === "polling";
/** The service worker sends one request by itself, so it is told the address when it differs. */
export const workerFile = "/push.js" + (API ? "?api=" + encodeURIComponent(API) : "");
