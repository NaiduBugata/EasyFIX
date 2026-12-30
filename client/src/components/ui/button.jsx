import { twMerge } from "tailwind-merge";
export function Button({ className, ...props }) {
  return (
    <button
      className={twMerge(
        "inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 font-semibold text-white hover:opacity-85 disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
