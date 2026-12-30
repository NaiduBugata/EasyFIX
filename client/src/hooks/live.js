import { useEffect } from "react";
import { liveUrl } from "../services/server";
export function useLive(id, refresh) {
  useEffect(() => {
    if (!id) return;
    let socket,
      timer,
      done = false;
    function connect() {
      socket = new WebSocket(liveUrl());
      socket.onmessage = () => refresh();
      socket.onclose = () => {
        if (!done) timer = setTimeout(connect, 6000);
      };
    }
    connect();
    return () => {
      done = true;
      clearTimeout(timer);
      socket.close();
    };
  }, [id]);
}
