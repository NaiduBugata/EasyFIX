import { useEffect } from "react";
import { api } from "../services/api";
import { poll } from "../services/app";
import { liveElsewhere, liveUrl, polling } from "../services/server";
export function useLive(id, refresh) {
  useEffect(() => {
    if (!id) return;
    if (polling) {
      const ask = () => document.visibilityState === "visible" && poll();
      const every = setInterval(ask, 10000);
      document.addEventListener("visibilitychange", ask);
      return () => {
        clearInterval(every);
        document.removeEventListener("visibilitychange", ask);
      };
    }
    let socket,
      timer,
      done = false;
    const again = () => {
      if (!done) timer = setTimeout(connect, 6000);
    };
    async function connect() {
      let ticket = "";
      if (liveElsewhere) {
        try {
          ticket = "?ticket=" + encodeURIComponent((await api.post("/live/ticket", {})).ticket);
        } catch {
          return again();
        }
        if (done) return;
      }
      socket = new WebSocket(liveUrl() + ticket);
      socket.onmessage = () => refresh();
      socket.onclose = again;
    }
    connect();
    return () => {
      done = true;
      clearTimeout(timer);
      socket?.close();
    };
  }, [id]);
}
