// The one field for mobile numbers. Use it for every phone number, with a name, with value and onChange, or with react-hook-form's register.
import { useTranslation } from "react-i18next";
import { PHONE_ERROR, isPhone, phoneDigits } from "../services/phone";

export default function PhoneNumberInput({ onChange, ...rest }) {
  const { t } = useTranslation();
  const change = (e) => {
    const box = e.target;
    const clean = phoneDigits(box.value);
    if (clean !== box.value) {
      const at = phoneDigits(box.value.slice(0, box.selectionStart ?? undefined)).length;
      box.value = clean;
      if (document.activeElement === box) box.setSelectionRange(at, at);
    }
    box.setCustomValidity("");
    onChange?.(e);
  };
  // The browser would cut a pasted "+91 98765 43210" to ten characters before its digits could be read.
  const paste = (e) => {
    e.preventDefault();
    const box = e.target;
    const digits = phoneDigits(e.clipboardData.getData("text"));
    if (!digits || box.readOnly) return;
    if (isPhone(digits)) box.select();
    const room = 10 - box.value.length + (box.selectionEnd - box.selectionStart);
    box.setRangeText(digits.slice(0, room), box.selectionStart, box.selectionEnd, "end");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return (
    <input
      autoComplete="tel-national" placeholder={t("Enter 10-digit mobile number")} pattern="[0-9]{10}" {...rest}
      type="tel" inputMode="numeric" maxLength={10} onChange={change} onPaste={paste} onInvalid={(e) => e.target.setCustomValidity(t(PHONE_ERROR))}
    />
  );
}
