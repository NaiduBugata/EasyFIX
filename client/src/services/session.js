// Whether this browser is signed in, asked once and shared by the public website and the portals.
import { api, refused } from "./api";

export const SESSION = {
  queryKey: ["session"],
  queryFn: async () => {
    const status = await api.get("/session");
    if (status?.authenticated && status?.needsRefresh) {
      try {
        await api.post("/refresh", {});
        return await api.get("/session");
      } catch (e) {
        if (!refused(e)) throw e;
        return { authenticated: false, needsRefresh: false };
      }
    }
    return status;
  },
  // Signing in and out write it directly, and a session that ends is noticed by the next request.
  staleTime: Infinity,
  // Without an answer it is asked again, instead of taking the person for signed out.
  refetchInterval: (q) => (q.state.status === "error" ? 4000 : false),
  refetchOnWindowFocus: false,
};
