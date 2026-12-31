// First-login language selection, address setup dialog, and post-login / header saved address selection dialog.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Briefcase, Check, CheckCircle2, Globe, Home, MapPin, Plus, TriangleAlert } from "lucide-react";
import { Dialog, Status } from "../admin/ui";
import { LANGUAGES, language as normalizeLang } from "../../locales";
import { usePreferencesStore } from "../../stores/preferences";
import { api } from "../../services/api";
import { fail, refresh, update } from "../../services/app";
import { useChoice } from "../../stores/choice";
import AddressDialog from "./AddressDialog";
import { formatAddress } from "./AddressForm";

const LABEL_ICON = { Home, Work: Briefcase, Other: MapPin };

export function FirstLoginLanguageDialog({ open }) {
  const { t, i18n } = useTranslation();
  const { lang, setLanguage } = usePreferencesStore();
  const current = normalizeLang(lang || i18n.language);
  const [busy, setBusy] = useState(false);

  async function confirmLanguage() {
    setBusy(true);
    try {
      await api.post("/customer/language-setup", { language: current });
      await refresh();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      sticky
      size="sm"
      icon={Globe}
      title={t("Choose your preferred language")}
      subtitle={t("Select the language you would like to use in EasyFIX. You can change this anytime in your profile.")}
      footer={
        <button type="button" className="ef-btn ef-btn-primary w-full" disabled={busy} onClick={confirmLanguage}>
          {t(busy ? "Saving…" : "Continue")}
        </button>
      }
    >
      <div className="ef-lang-pick" role="radiogroup" aria-label={t("Language")}>
        {LANGUAGES.map(([code, label]) => {
          const active = code === current;
          return (
            <button
              key={code}
              type="button"
              role="radio"
              aria-checked={active}
              lang={code}
              className="ef-addr-select-item"
              data-selected={active || undefined}
              onClick={() => setLanguage(code)}
            >
              <span className="ef-addr-select-icon" aria-hidden="true">
                <Globe size={17} />
              </span>
              <span className="ef-addr-select-body">
                <b>{label}</b>
              </span>
              <span className="ef-addr-select-check" aria-hidden="true">
                {active && <Check size={16} />}
              </span>
            </button>
          );
        })}
      </div>
    </Dialog>
  );
}

export function FirstLoginAddressDialog({ open, user, catalog }) {
  const { t } = useTranslation();
  const { selectAddress } = useChoice();
  const [addOpen, setAddOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function skip() {
    setBusy(true);
    try {
      await api.post("/customer/address-setup", { action: "skip" });
      await refresh();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Dialog
        open={open && !addOpen}
        onClose={skip}
        sticky
        size="md"
        icon={MapPin}
        title={t("Welcome! Set up your service address")}
        subtitle={t("Add your address to check service availability in your area, or skip and browse services first.")}
        footer={
          <>
            <button type="button" className="ef-btn ef-btn-secondary" disabled={busy} onClick={skip}>
              {t("Skip for Now")}
            </button>
            <button type="button" className="ef-btn ef-btn-primary" disabled={busy} onClick={() => setAddOpen(true)}>
              <Plus size={16} aria-hidden="true" /> {t("Add Address")}
            </button>
          </>
        }
      >
        <div className="ef-setup-intro">
          <p className="ef-muted">
            {t("Saving an address helps EasyFIX show accurate service availability and speeds up your booking. You can always add or manage addresses later under Profile → My Addresses.")}
          </p>
        </div>
      </Dialog>

      <AddressDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        catalog={catalog}
        title="Add Your First Address"
        onSaved={(saved) => {
          if (saved && user?._id) selectAddress(user._id, saved, catalog);
          update({ notice: "Address saved." });
        }}
      />
    </>
  );
}

export function SelectAddressDialog({ open, onClose, mandatory = false, user, addresses = [], catalog, onChosen }) {
  const { t } = useTranslation();
  const { activeAddress, selectAddress } = useChoice();
  const selectedId = activeAddress?.userId === user?._id ? activeAddress?.addressId : null;
  const [addOpen, setAddOpen] = useState(false);

  function pick(addr) {
    selectAddress(user?._id, addr, catalog);
    onChosen?.(addr);
    onClose?.();
  }

  return (
    <>
      <Dialog
        open={open && !addOpen}
        onClose={mandatory ? undefined : onClose}
        sticky={mandatory}
        size="md"
        icon={MapPin}
        title={t("Select Service Location")}
        subtitle={t("Choose one of your saved addresses to view local services and pricing.")}
        footer={
          <>
            {!mandatory && (
              <button type="button" className="ef-btn ef-btn-secondary" onClick={onClose}>
                {t("Close")}
              </button>
            )}
            <button type="button" className="ef-btn ef-btn-primary" onClick={() => setAddOpen(true)}>
              <Plus size={15} aria-hidden="true" /> {t("Add Address")}
            </button>
          </>
        }
      >
        {!addresses.length ? (
          <div className="ef-addr-empty" role="status">
            <MapPin size={22} aria-hidden="true" />
            <div>
              <b>{t("No saved addresses yet.")}</b>
              <p className="ef-muted text-sm">{t("Add an address to select your service location.")}</p>
            </div>
          </div>
        ) : (
          <ul className="ef-addr-select-list" aria-label={t("Saved addresses")}>
            {addresses.map((addr) => {
              const Icon = LABEL_ICON[addr.label] || MapPin;
              const isDefault = Boolean(addr.isDefault);
              const isSelected = selectedId === addr._id;
              const available = addr.availability ? addr.availability.available : true;
              const availMsg = addr.availability?.message || (available ? "Services available at this address." : "Services unavailable at this address.");
              return (
                <li key={addr._id}>
                  <button
                    type="button"
                    className="ef-addr-select-item"
                    data-default={isDefault || undefined}
                    data-selected={isSelected || undefined}
                    onClick={() => pick(addr)}
                  >
                    <span className="ef-addr-select-icon" aria-hidden="true">
                      <Icon size={18} />
                    </span>
                    <span className="ef-addr-select-body">
                      <span className="ef-addr-select-head">
                        <b>{t(addr.label || "Home")}</b>
                        {isDefault && <Status value="Default" tone="info" label={t("Default")} />}
                        {isSelected && <Status value="Selected" tone="success" label={t("Selected")} />}
                      </span>
                      <span className="ef-addr-select-text">{formatAddress(addr)}</span>
                      <span className="ef-addr-avail-inline" data-ok={available ? "true" : "false"}>
                        {available ? <CheckCircle2 size={13} aria-hidden="true" /> : <TriangleAlert size={13} aria-hidden="true" />}
                        {t(availMsg)}
                      </span>
                    </span>
                    <span className="ef-addr-select-check" aria-hidden="true">
                      {isSelected && <Check size={16} />}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Dialog>

      <AddressDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        catalog={catalog}
        onSaved={(saved) => {
          if (saved && user?._id) {
            selectAddress(user._id, saved, catalog);
            onChosen?.(saved);
            onClose?.();
          }
        }}
      />
    </>
  );
}
