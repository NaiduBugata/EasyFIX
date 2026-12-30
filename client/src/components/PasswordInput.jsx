import { forwardRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";

const PasswordInput = forwardRef(function PasswordInput(
  { className = "", style, ...props },
  ref,
) {
  const [visible, setVisible] = useState(false);
  const { t } = useTranslation();
  const label = visible ? t("Hide password") : t("Show password");

  return (
    <div className="relative w-full min-w-0">
      <input
        ref={ref}
        type={visible ? "text" : "password"}
        className={className}
        style={{ paddingRight: "2.75rem", ...style }}
        {...props}
      />
      <button
        type="button"
        aria-label={label}
        aria-pressed={visible}
        title={label}
        onClick={() => setVisible((v) => !v)}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-md bg-transparent flex items-center justify-center w-auto"
        style={{ color: "var(--ef-muted)" }}
      >
        {visible ? (
          <EyeOff size={18} aria-hidden="true" />
        ) : (
          <Eye size={18} aria-hidden="true" />
        )}
      </button>
    </div>
  );
});

export default PasswordInput;
