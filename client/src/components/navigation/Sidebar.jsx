// The one sidebar of all five portals: brand, the role's pages and the profile card at the bottom.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronDown, Folder, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { activeEntry, linkTo, navigationOf } from "../../portals/admin/navigation";
import { adminBase } from "../../services/portal";
import { useMarker } from "../site/useMarker";
import { PORTAL_ICONS, nameOf, pathOf } from "./pages";
import ProfileCard from "./ProfileCard";
import "../admin/admin.css";
import "../site/account.css";
import "../portal.css";

// Parents open their children in place, one at a time. The address decides which child is active.
function AccordionNav({ user, page, collapsed, expand, showTip, hideTip, close }) {
  const { t } = useTranslation();
  const { search } = useLocation();
  const navigation = useMemo(() => navigationOf(user), [user]);
  const active = activeEntry(navigation, page, search);
  const current = active?.group.label || "";
  const [open, setOpen] = useState(current);
  const list = useRef(null);
  useEffect(() => {
    setOpen(current);
  }, [current, page, search]);
  useEffect(() => {
    list.current?.querySelector("[aria-current=page]")?.scrollIntoView({ block: "nearest" });
  }, [active?.child.label, collapsed]);
  return (
    <nav className="ef-nav" ref={list} onScroll={hideTip}>
      {navigation.map((g) => {
        const Icon = g.icon;
        const here = current === g.label;
        const tip = { onMouseEnter: (e) => showTip(e, t(g.label)), onMouseLeave: hideTip, onFocus: (e) => showTip(e, t(g.label)), onBlur: hideTip };
        if (!g.items)
          return (
            <Link key={g.label} to={linkTo(g)} className={here ? "active" : undefined} aria-current={here ? "page" : undefined} aria-label={collapsed ? t(g.label) : undefined} onClick={close} {...tip}>
              <Icon aria-hidden />
              <span className="ef-label">{t(g.label)}</span>
            </Link>
          );
        const shown = open === g.label && !collapsed;
        const id = "ef-nav-" + g.label.replace(/\W/g, "-");
        return (
          <div key={g.label} className="ef-nav-group" data-open={shown} data-current={here}>
            <button
              type="button"
              className="ef-nav-parent"
              aria-expanded={shown}
              aria-controls={id}
              aria-label={collapsed ? t(g.label) : undefined}
              onClick={() => (hideTip(), collapsed ? (expand(), setOpen(g.label)) : setOpen(shown ? "" : g.label))}
              {...tip}
            >
              <Icon aria-hidden />
              <span className="ef-label">{t(g.label)}</span>
              <ChevronDown className="ef-nav-chevron ef-label" aria-hidden />
            </button>
            <div className="ef-nav-children" id={id} role="group" aria-label={t(g.label)} inert={!shown}>
              <div>
                {g.items.map((x) => {
                  const on = active?.child === x;
                  return (
                    <Link key={x.label} to={linkTo(x)} className={on ? "active" : undefined} aria-current={on ? "page" : undefined} onClick={close}>
                      <span>{t(x.label)}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}

/** Sidebar state: collapsed on desktop (remembered), drawer on mobile. */
export function useAdminSidebar(storageKey = "easyfix.admin.sidebar") {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(storageKey) === "collapsed");
  const [mobileOpen, setMobileOpen] = useState(false);
  useEffect(() => {
    localStorage.setItem(storageKey, collapsed ? "collapsed" : "expanded");
  }, [collapsed, storageKey]);
  return { collapsed, setCollapsed, mobileOpen, setMobileOpen };
}

export function PortalSidebar({ accordion = false, page, pages, portalBase = "/admin", roleLabel, navLabel = "Navigation", user, brand, icon, sidebar, onSignOut, counts, links }) {
  const { t, i18n } = useTranslation();
  const { collapsed, setCollapsed, mobileOpen, setMobileOpen } = sidebar;
  const [tip, setTip] = useState(null);
  const closeRef = useRef(null);
  const list = useRef(null);
  const marker = useMarker(list, [page, links?.find((x) => x.active)?.label, collapsed, i18n.language]);
  const mobile = () => innerWidth < 900;
  const close = () => setMobileOpen(false);
  const hideTip = () => setTip(null);
  useEffect(() => {
    if (!mobileOpen) return;
    closeRef.current?.focus();
    const key = (e) => e.key === "Escape" && !document.getElementById("side-menu") && close();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [mobileOpen]);
  const showTip = (e, text) => {
    if (!collapsed || mobile()) return;
    const r = e.currentTarget.getBoundingClientRect();
    setTip({ text, top: r.top + r.height / 2, left: r.right + 10 });
  };
  const toggleLabel = collapsed ? t("Expand sidebar") : t("Collapse sidebar");
  // Pages by name for a portal; the Customer's layout brings its own links, which also lead outside the portal.
  const entries = links
    ? links.map((x) => ({ key: x.label, to: x.to, Icon: x.icon, text: t(x.label), on: x.active }))
    : pages.map((p) => ({ key: p, to: pathOf(portalBase, pages, p), Icon: PORTAL_ICONS[p] || Folder, text: t(nameOf(portalBase, p)), on: p === page }));
  return (
    <>
      <aside id="ef-admin-sidebar" className="ef-sidebar" data-collapsed={collapsed} data-mobile-open={mobileOpen} aria-label={navLabel}>
        <div className="ef-sidebar-top">
          <Link to={links ? links[0].to : portalBase} className="ef-brand" onClick={close} aria-label={brand.name}>
            <img src={icon} alt="" />
            <span className="ef-label">{brand.name}</span>
          </Link>
          <button type="button" className="ef-icon-btn ef-desktop-only" aria-label={toggleLabel} aria-expanded={!collapsed} aria-controls="ef-admin-sidebar" onClick={() => (hideTip(), setCollapsed(!collapsed))} onMouseEnter={(e) => showTip(e, toggleLabel)} onMouseLeave={hideTip}>
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
          <button ref={closeRef} type="button" className="ef-icon-btn ef-mobile-only" aria-label={t("Close navigation")} onClick={close}>
            <X size={18} />
          </button>
        </div>
        {accordion ? (
          <AccordionNav user={user} page={page} collapsed={collapsed && !mobileOpen} expand={() => setCollapsed(false)} showTip={showTip} hideTip={hideTip} close={close} />
        ) : (
          <nav className="ef-nav" ref={list} onScroll={hideTip}>
            <i className="side-marker" style={marker} aria-hidden="true" />
            {entries.map(({ key, to, Icon, text, on }) => (
              <Link key={key} to={to} className={on ? "active" : undefined} aria-current={on ? "page" : undefined} aria-label={counts?.[key] ? text + ": " + counts[key] : text} onClick={() => (hideTip(), close())} onMouseEnter={(e) => showTip(e, text)} onMouseLeave={hideTip} onFocus={(e) => showTip(e, text)} onBlur={hideTip}>
                <Icon aria-hidden="true" />
                <span className="ef-label">{text}</span>
                {counts?.[key] > 0 && <b>{counts[key]}</b>}
              </Link>
            ))}
          </nav>
        )}
        <ProfileCard user={user} role={roleLabel} to={portalBase + "/Profile"} close={close} onSignOut={onSignOut} showTip={showTip} hideTip={hideTip} />
      </aside>
      {mobileOpen && <div className="ef-backdrop ef-mobile-only" aria-hidden onClick={close} />}
      {tip && <div className="ef-tooltip" role="tooltip" style={{ top: tip.top, left: tip.left }}>{tip.text}</div>}
    </>
  );
}

export function AdminSidebar(props) {
  const { t } = useTranslation();
  return <PortalSidebar {...props} accordion portalBase={adminBase()} roleLabel={t(props.user.super ? "Super Admin" : "Administrator")} navLabel={t("Admin navigation")} />;
}
