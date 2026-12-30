// What is shown while something is on its way: the outline of a page, never an empty screen. The first one is in index.html.
import { useTranslation } from "react-i18next";

/** Inside a portal, where the sidebar and the top bar stay as they are. */
export const PageLoading = () => {
  const { t } = useTranslation();
  return (
  <div className="ef-loading" role="status" aria-label={t("Loading")}>
    <i /><i /><i />
  </div>
);
};

/** The whole window, before the portal itself is there. */
export const AppLoading = () => {
  const { t } = useTranslation();
  return (
  <div className="boot" data-kind={window.bootKind(location.pathname)}>
    <div className="boot-side"><i /><i /><i /><i /><i /><i /></div>
    <div className="boot-top" />
    <div className="boot-page" role="status" aria-label={t("Loading EasyFIX")}><i /><i /><i /><i /></div>
  </div>
);
};
