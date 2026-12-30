// The rule for every mobile number: exactly ten digits, kept as text. The backend repeats it (schemas/forms.py).
export const PHONE_ERROR = "Please enter a valid 10-digit mobile number.";
export const isPhone = (value) => /^[0-9]{10}$/.test(value || "");

/** Only the digits, at most ten. A country code or leading zero in front of a full number is left out. */
export function phoneDigits(value) {
  const digits = String(value ?? "").replace(/[^0-9]/g, "");
  return (digits.length > 10 ? digits.replace(/^(?:0{0,2}91|0)(?=[0-9]{10}$)/, "") : digits).slice(0, 10);
}
