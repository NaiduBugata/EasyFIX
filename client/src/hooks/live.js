import { useEffect } from "react";
import { api } from "../services/api";
import { liveElsewhere, liveUrl } from "../services/server";
export function useLive(id, refresh) {
  useEffect(() => {
    if (!id) return;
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
