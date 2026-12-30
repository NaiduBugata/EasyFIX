import axios from "axios";
import { apiUrl } from "./server";
import { shaped } from "./shape";

export const api = axios.create({
  baseURL: apiUrl(""),
  withCredentials: true,
});

const refreshClient = axios.create({
  baseURL: apiUrl(""),
  withCredentials: true,
});

/** The server answered that the sign-in is over. No answer, or a server error, says nothing about it. */
export const refused = (e) => e.response?.status >= 400 && e.response.status < 500;

let rotating = null;
let onAuthFailure = null;

export function setAuthFailureHandler(handler) {
  onAuthFailure = handler;
}

function normalizePath(url = "") {
  const clean = String(url).split("?")[0].trim();
  return clean.startsWith("/api/") ? clean.slice(4) : clean;
}

const NO_REFRESH_PATHS = new Set([
  "/login",
  "/refresh",
  "/logout",
  "/session",
  "/customer/register",
  "/worker/register",
  "/activate",
]);

api.interceptors.response.use(
  (r) => (r.config.method === "get" ? shaped(normalizePath(r.config.url), r.data) : r.data),
  async (e) => {
    const c = e.config || {};
    const path = normalizePath(c.url);
    if (
      e.response?.status === 401 &&
      !c.retry &&
      !NO_REFRESH_PATHS.has(path)
    ) {
      try {
        rotating ??= refreshClient.post("/refresh", {}).finally(() => {
          rotating = null;
        });
        await rotating;
        return api({ ...c, retry: true });
      } catch (refreshError) {
        if (refused(refreshError)) onAuthFailure?.();
        throw refreshError;
      }
    }
    throw e;
  },
);
