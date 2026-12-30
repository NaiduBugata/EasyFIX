// What the public pages know: the Admin's catalog, the public figures and who is signed in. None of it holds up the first view.
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { said } from "../../locales";
import { api, setAuthFailureHandler } from "../../services/api";
import { useLive } from "../../hooks/live";
import { client, refresh, update } from "../../services/app";
import { SESSION } from "../../services/session";
import { readState } from "../../services/portal";
import { usePreferencesSync } from "../../stores/preferences";

export const useCatalog = () => useQuery({ queryKey: ["catalog"], queryFn: () => api.get("/catalog"), staleTime: 30000 });
export const useFigures = () => useQuery({ queryKey: ["public"], queryFn: () => api.get("/public"), staleTime: 30000 });

export function useAccount() {
  const session = useQuery(SESSION);
  const signedIn = Boolean(session.data?.authenticated);
  const state = useQuery({ queryKey: ["state"], queryFn: () => readState(api), enabled: signedIn, staleTime: 5000 });
  return { user: signedIn ? state.data?.user : null, state: signedIn ? state.data : null, pending: session.isPending || (signedIn && state.isPending), failed: session.isError || (signedIn && state.isError) };
}

/** Theme and language of the signed-in person, and a quiet sign-out when the session has ended. */
export function useSiteSession(user) {
  usePreferencesSync(user?._id);
  useLive(user?.role === "customer" && !user.mustChange ? user._id : null, refresh);
  useEffect(() => {
    setAuthFailureHandler(() => {
      if (!client.getQueryData(["session"])?.authenticated) return;
      client.setQueryData(["session"], { authenticated: false, needsRefresh: false });
      client.removeQueries({ queryKey: ["state"] });
      if (/^\/customer(\/|$)/i.test(location.pathname)) update({ error: "Session expired. Please sign in again.", notice: "" });
    });
    return () => setAuthFailureHandler(null);
  }, []);
}

export function useWords() {
  const { t, i18n } = useTranslation();
  return { t, lang: i18n.language, name: (x) => said(x), about: (x) => said(x, "description") };
}

export const categoryOf = (catalog, item) => (catalog?.services || []).find((c) => c._id === item?.category);
/** Whether the Admin offers this service in the locality; a service or category without a list is offered everywhere. */
export const offeredIn = (catalog, item, area) => !area || [item?.areas, categoryOf(catalog, item)?.areas].every((only) => !only?.length || only.includes(area));
/** Whether an active service location has this name. */
export const serves = (catalog, area) => Boolean(area) && (catalog?.localities || []).some((x) => x._id === area);
/** A chosen place that EasyFIX does not serve, or no longer. */
export const unserved = (catalog, place) => Boolean(place && catalog) && !serves(catalog, place.area);
/** An active service location of the catalog in the shape used by the locality search. */
export const asPlace = (x) => ({ area: x._id, name: x.name, te: x.te, pins: x.pins || [], mandal: x.mandal, municipality: x.municipality, district: x.district, state: x.state, status: "active" });
