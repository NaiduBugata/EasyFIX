// Shared Customer "My Addresses" management section (used under Customer Profile and Saved Addresses tab).
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Briefcase, Check, CheckCircle2, Home, MapPin, Pencil, Plus, Star, Trash2, TriangleAlert } from "lucide-react";
import { Confirm, Status } from "../admin/ui";
import { api } from "../../services/api";
import { fail, refresh, update } from "../../services/app";
import { useChoice } from "../../stores/choice";
import AddressDialog from "./AddressDialog";
import { formatAddress } from "./AddressForm";

const LABEL_ICON = { Home, Work: Briefcase, Other: MapPin };

export default function CustomerAddresses({ d, catalog, embedded = false }) {
  const { t } = useTranslation();
  const addresses = d?.addresses || [];
  const userId = d?.user?._id;
  const { activeAddress, selectAddress, clearActiveAddress } = useChoice();
  const selectedId = activeAddress?.userId === userId ? activeAddress?.addressId : null;

  const [formOpen, setFormOpen] = useState(false);
  const [editingAddr, setEditingAddr] = useState(null);
  const [deletingAddr, setDeletingAddr] = useState(null);
  const [busyId, setBusyId] = useState("");

  async function setDefault(addr) {
    setBusyId(addr._id);
    try {
      await api.post("/addresses/" + addr._id + "/default", {});
      await refresh();
      update({ notice: "Default address updated." });
    } catch (e) {
      fail(e);
    } finally {
      setBusyId("");
    }
  }

  function useAsCurrent(addr) {
    selectAddress(userId, addr, catalog);
    update({ notice: "Service location updated." });
  }

  async function confirmDelete(addr) {
    setBusyId(addr._id);
    try {
      const res = await api.post("/addresses/" + addr._id + "/delete", {});
      const wasActive = selectedId === addr._id;
      await refresh();
      if (wasActive) {
        const remaining = addresses.filter((x) => x._id !== addr._id);
        if (remaining.length === 1) {
          selectAddress(userId, remaining[0], catalog);
        } else {
          clearActiveAddress();
        }
      }
      update({ notice: "Address deleted." });
      return res;
    } catch (e) {
      fail(e);
    } finally {
      setBusyId("");
    }
  }

  return (
    <section className={embedded ? "acc-card ef-my-addrs" : "ef-panel ef-my-addrs"} data-tone={embedded ? "steel" : undefined} aria-label={t("My Addresses")}>
      <div className="ef-my-addrs-head">
        <div className="acc-title" style={{ marginBottom: 0 }}>
          {embedded && <span aria-hidden="true"><MapPin size={17} /></span>}
          <div>
            <h2>{t("My Addresses")}</h2>
            {!embedded && <p className="ef-muted text-sm">{t("Manage your saved addresses and active service location.")}</p>}
          </div>
        </div>
        <button
          type="button"
          className="ef-btn ef-btn-primary ef-btn-sm"
          onClick={() => {
            setEditingAddr(null);
            setFormOpen(true);
          }}
        >
          <Plus size={15} aria-hidden="true" /> {t("Add Address")}
        </button>
      </div>

      {!addresses.length ? (
        <div className="ef-addr-empty" role="status">
          <MapPin size={22} aria-hidden="true" />
          <div>
            <b>{t("No saved addresses yet.")}</b>
            <p className="ef-muted text-sm">{t("Add an address to check service availability and book services faster.")}</p>
          </div>
        </div>
      ) : (
        <ul className="ef-addr-grid" data-single={addresses.length === 1 ? "" : undefined} aria-label={t("Saved addresses")}>
          {addresses.map((addr) => {
            const Icon = LABEL_ICON[addr.label] || MapPin;
            const isDefault = Boolean(addr.isDefault);
            const isSelected = selectedId === addr._id;
            const available = addr.availability ? addr.availability.available : true;
            const availMsg = addr.availability?.message || (available ? "Services available at this address." : "Services unavailable at this address.");
            const fullText = formatAddress(addr);
            const busy = busyId === addr._id;

            return (
              <li key={addr._id} className="ef-addr-card" data-selected={isSelected || undefined} data-default={isDefault || undefined}>
                <div className="ef-addr-card-top">
                  <span className="ef-addr-label-tag">
                    <Icon size={14} aria-hidden="true" /> {t(addr.label || "Home")}
                  </span>
                  <div className="ef-addr-badges">
                    {isDefault && <Status value="Default" tone="info" label={t("Default")} />}
                    {isSelected && <Status value="Current" tone="success" label={t("Selected")} />}
                  </div>
                </div>

                <p className="ef-addr-card-text">{fullText}</p>

                <div className="ef-addr-card-meta">
                  <span className="ef-addr-avail-inline" data-ok={available ? "true" : "false"}>
                    {available ? <CheckCircle2 size={14} aria-hidden="true" /> : <TriangleAlert size={14} aria-hidden="true" />}
                    {t(availMsg)}
                  </span>
                  {addr.lat != null && addr.lng != null ? (
                    <small className="ef-muted ef-addr-pin-tag">
                      <MapPin size={12} className="inline" aria-hidden="true" /> {t("Location pinned")}
                    </small>
                  ) : (
                    <small className="ef-muted">{t("Manual address")}</small>
                  )}
                </div>

                <div className="ef-addr-card-actions">
                  {!isSelected && (
                    <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={busy} onClick={() => useAsCurrent(addr)}>
                      <Check size={14} aria-hidden="true" /> {t("Use Location")}
                    </button>
                  )}
                  {!isDefault && (
                    <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" disabled={busy} onClick={() => setDefault(addr)}>
                      <Star size={14} aria-hidden="true" /> {t("Set as Default")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="ef-btn ef-btn-ghost ef-btn-sm"
                    disabled={busy}
                    onClick={() => {
                      setEditingAddr(addr);
                      setFormOpen(true);
                    }}
                  >
                    <Pencil size={14} aria-hidden="true" /> {t("Edit")}
                  </button>
                  <button type="button" className="ef-btn ef-btn-danger-outline ef-btn-sm" disabled={busy} onClick={() => setDeletingAddr(addr)}>
                    <Trash2 size={14} aria-hidden="true" /> {t("Delete")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <AddressDialog
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          setEditingAddr(null);
        }}
        initial={editingAddr}
        catalog={catalog}
        onSaved={(saved) => {
          if (saved && (selectedId === saved._id || addresses.length === 0)) {
            selectAddress(userId, saved, catalog);
          }
          update({ notice: editingAddr ? "Address updated." : "Address saved." });
        }}
      />

      <Confirm
        open={Boolean(deletingAddr)}
        onClose={() => setDeletingAddr(null)}
        title={t("Delete this address?")}
        message={t("Existing bookings made with this address will keep their saved address details.")}
        confirmLabel={t("Delete")}
        onConfirm={() => confirmDelete(deletingAddr)}
      />
    </section>
  );
}
