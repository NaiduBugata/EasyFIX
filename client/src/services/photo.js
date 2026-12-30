// The profile photo of an account, fetched once and shared by the menu and the profile page.
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export const usePhoto = (user) =>
  useQuery({
    queryKey: ["photo", user],
    enabled: Boolean(user),
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const rows = await api.get("/files/profile/" + user);
      return Array.isArray(rows) && rows.length ? URL.createObjectURL(await api.get("/attachment/" + rows[0]._id, { responseType: "blob" })) : "";
    },
  }).data || "";
