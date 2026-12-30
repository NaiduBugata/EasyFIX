// Shared parts for record windows: account security (password reset in its own dialog),
// a small location window built on the existing map, and star ratings.
import { useState } from "react";
import i18n from "i18next";
import { useTranslation } from "react-i18next";
import { KeyRound, MapPin, ShieldCheck } from "lucide-react";
import { PasswordForm } from "../Workspace";
import OpsMap, { MARKER } from "../maps/OpsMap";
import { DetailHeader, Dialog, Fields, Section } from "./ui";

// Account Security section with a compact action; the reset form opens in a small secure dialog.
export function AccountSecurity({ target, name, children }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Section title="Account security" icon={ShieldCheck}>
      <div className="ef-security-row">
        <p>{t("Reset this account's password after verifying the person's identity privately. Stored passwords are never shown.")}</p>
        <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setOpen(true)}>
          <KeyRound size={14} />{" "}{t("Reset password")}
        </button>
      </div>
      {children}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        size="sm"
        label={i18n.t("Reset password for") + " " + name}
        header={<DetailHeader icon={KeyRound} eyebrow="Account security" title={i18n.t("Reset password for") + " " + name} />}
        footer={
          <button type="button" className="ef-btn ef-btn-secondary" onClick={() => setOpen(false)}>
            {t("Close")}
          </button>
        }
      >
        <p className="ef-note" data-tone="warning">
          {t("Confirm with your own administrator password, then set a temporary password of at least 12 characters. The user must change it at their next sign-in.")}
        </p>
        <div className="ef-password-reset">
          <PasswordForm target={target} />
        </div>
      </Dialog>
    </Section>
  );
}

// Map window for one address (uses the existing map component).
export function LocationWindow({ open, onClose, title, address, locality, coordinates }) {
  const { t } = useTranslation();
  if (!open) return null;
  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      label={i18n.t("Location:") + " " + title}
      header={<DetailHeader icon={MapPin} eyebrow="Location" title={title} meta={[locality]} />}
      footer={
        <button type="button" className="ef-btn ef-btn-primary" onClick={onClose}>
          {t("Done")}
        </button>
      }
    >
      <Section title="Address" icon={MapPin}>
        <Fields
          items={[
            ["Address", address],
            ["Locality", locality],
            ["Coordinates", coordinates ? coordinates.slice().reverse().map((n) => Number(n).toFixed(5)).join(", ") : "Not pinned (manual address)"],
          ]}
        />
      </Section>
      {coordinates ? (
        <OpsMap height={380} points={[{ id: "address", location: coordinates, color: MARKER.booking, shape: "pin", title }]} label={i18n.t("Map of") + " " + title} />
      ) : null}
    </Dialog>
  );
}

export { Stars } from "../Rating";
