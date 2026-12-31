// Compact Customer Service Booking Address Selection:
// - Header ("Service Address" left, "+ Add Address" right opening shared AddressDialog)
// - Compact radio cards displaying label, Default badge (when applicable), single availability badge, and full formatted address
// - Shows warning banner only when selected address/service is unavailable or validation fails (no duplicate green box)
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Briefcase, Home, MapPin, Plus, TriangleAlert } from "lucide-react";
import { Status } from "./admin/ui";
import AddressDialog from "./addresses/AddressDialog";
import { formatAddress } from "./addresses/AddressForm";
import { api } from "../services/api";
import { useChoice } from "../stores/choice";

const LABEL_ICON = { Home, Work: Briefcase, Other: MapPin };

export default function BookingPlace({
  user,
  addresses = [],
  catalog,
  serviceId,
  selectedId,
  onSelect,
  availability,
  onAvailabilityChange,
}) {
  const { t } = useTranslation();
  const { activeAddress, selectAddress } = useChoice();
  const [addOpen, setAddOpen] = useState(false);
  const [availVersion, setAvailVersion] = useState(0);

  // Preselect currently active address, else default address, else first saved address.
  useEffect(() => {
    if (!addresses.length) {
      if (selectedId) onSelect("");
      return;
    }
    if (selectedId && addresses.some((a) => a._id === selectedId)) return;
    const sessionId = activeAddress?.userId === user?._id ? activeAddress?.addressId : null;
    const preferred =
      (sessionId && addresses.find((a) => a._id === sessionId)) ||
      addresses.find((a) => a.isDefault) ||
      addresses[0];
    if (preferred) onSelect(preferred._id);
  }, [addresses, selectedId, activeAddress, user?._id]);

  // Revalidate service availability from backend whenever selected address or service changes.
  useEffect(() => {
    if (!selectedId || !serviceId) {
      onAvailabilityChange(null);
      return;
    }
    let live = true;
    onAvailabilityChange({ checking: true, available: false, serviceAvailable: false, message: "" });
    api
      .post("/locations/availability", { addressId: selectedId, serviceId })
      .then((res) => {
        if (live) onAvailabilityChange({ checking: false, ...res });
      })
      .catch(() => {
        if (live) {
          onAvailabilityChange({
            checking: false,
            available: false,
            serviceAvailable: false,
            error: true,
            message: "Unable to verify service availability right now. Please try again.",
          });
        }
      });
    return () => {
      live = false;
    };
  }, [selectedId, serviceId, availVersion]);

  const selectedAddr = addresses.find((a) => a._id === selectedId) || null;
  const showWarning = Boolean(selectedAddr && availability && !availability.checking && !availability.serviceAvailable);

  return (
    <div className="ef-book-addr">
      <div className="ef-book-addr-head">
        <h3>
          {t("Service Address")} <span className="ef-req" aria-hidden="true">*</span>
        </h3>
        <button type="button" className="ef-btn ef-btn-secondary ef-btn-xs" onClick={() => setAddOpen(true)}>
          <Plus size={14} aria-hidden="true" /> {t("Add Address")}
        </button>
      </div>

      {!addresses.length ? (
        <div className="ef-addr-empty" role="status">
          <MapPin size={20} aria-hidden="true" />
          <div>
            <b>{t("No saved addresses yet.")}</b>
            <p className="ef-muted">{t("Please add a valid service address before booking this service.")}</p>
          </div>
          <button type="button" className="ef-btn ef-btn-primary ef-btn-xs" onClick={() => setAddOpen(true)}>
            <Plus size={14} aria-hidden="true" /> {t("Add Address")}
          </button>
        </div>
      ) : (
        <>
          <fieldset className="ef-place-choice ef-book-addr-cards" aria-label={t("Service Address")}>
            {addresses.map((addr) => {
              const Icon = LABEL_ICON[addr.label] || MapPin;
              const chosen = selectedId === addr._id;
              const addrOk = chosen && availability && !availability.checking
                ? Boolean(availability.serviceAvailable)
                : (addr.availability ? addr.availability.available : true);
              const statusLabel = chosen && availability?.checking
                ? "Checking…"
                : addrOk
                  ? "Available"
                  : "Unavailable";
              const fullText = formatAddress(addr);
              return (
                <label key={addr._id} data-on={chosen ? "" : undefined}>
                  <input
                    type="radio"
                    name="service-address"
                    checked={chosen}
                    onChange={() => {
                      onSelect(addr._id);
                      selectAddress(user?._id, addr, catalog);
                    }}
                  />
                  <span className="ef-book-addr-radio" aria-hidden="true" />
                  <span className="ef-book-addr-card">
                    <span className="ef-book-addr-card-top">
                      <Icon size={14} aria-hidden="true" />
                      <b>{t(addr.label || "Home")}</b>
                      {addr.isDefault && <Status value="Default" tone="info" label={t("Default")} />}
                      <Status
                        value={statusLabel}
                        tone={chosen && availability?.checking ? "neutral" : addrOk ? "success" : "danger"}
                        label={t(statusLabel)}
                      />
                    </span>
                    <small className="ef-book-addr-text" title={fullText}>
                      {fullText}
                    </small>
                  </span>
                </label>
              );
            })}
          </fieldset>

          {showWarning && (
            <div className="ef-addr-avail" data-tone="danger" role="status">
              <TriangleAlert size={15} aria-hidden="true" />
              <span>{t(availability.message)}</span>
              {availability.error && (
                <button type="button" className="ef-link ml-auto" onClick={() => setAvailVersion((v) => v + 1)}>
                  {t("Retry")}
                </button>
              )}
            </div>
          )}
        </>
      )}

      <AddressDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        catalog={catalog}
        onSaved={(saved) => {
          if (saved?._id) {
            onSelect(saved._id);
            selectAddress(user?._id, saved, catalog);
            setAvailVersion((v) => v + 1);
          }
        }}
      />
    </div>
  );
}
