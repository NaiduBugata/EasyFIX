// Modal dialog wrapper around the single shared AddressForm.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MapPin } from "lucide-react";
import { Dialog } from "../admin/ui";
import AddressForm from "./AddressForm";

export default function AddressDialog({ open, onClose, initial = null, catalog, onSaved, title }) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const editing = Boolean(initial?._id);
  const formId = "ef-address-dialog-form";

  return (
    <Dialog
      open={open}
      onClose={onClose}
      sticky
      size="lg"
      icon={MapPin}
      title={t(title || (editing ? "Edit Address" : "Add Address"))}
      subtitle={t("Enter your address details or detect your location automatically.")}
      footer={
        <>
          <button type="button" className="ef-btn ef-btn-secondary" onClick={onClose} disabled={saving}>
            {t("Cancel")}
          </button>
          <button type="submit" form={formId} className="ef-btn ef-btn-primary" disabled={saving}>
            {t(saving ? "Saving…" : editing ? "Update Address" : "Save Address")}
          </button>
        </>
      }
    >
      <AddressForm
        formId={formId}
        hideFooter
        initial={initial}
        catalog={catalog}
        onBusyChange={setSaving}
        onSaved={(saved) => {
          onSaved?.(saved);
          onClose?.();
        }}
        onCancel={onClose}
      />
    </Dialog>
  );
}
