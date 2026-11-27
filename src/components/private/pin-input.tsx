import { useId, useRef } from "react";
import { cn } from "@/lib/utils";

const MAX = 8;

/**
 * Campo de PIN: um input numérico de verdade (teclado numérico no celular,
 * colar funciona) desenhado como bolinhas. 4 a 8 dígitos.
 */
export function PinInput({
  value,
  onChange,
  onComplete,
  disabled,
  autoFocus,
  label,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  /** chamado quando chega no tamanho máximo */
  onComplete?: () => void;
  disabled?: boolean;
  autoFocus?: boolean;
  label: string;
  className?: string;
}) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  const slots = Math.max(4, Math.min(MAX, value.length + (value.length < MAX ? 1 : 0)));

  return (
    <div className={cn("relative", className)} onClick={() => ref.current?.focus()}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input
        ref={ref}
        id={id}
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        maxLength={MAX}
        value={value}
        disabled={disabled}
        autoFocus={autoFocus}
        onChange={(e) => {
          const next = e.target.value.replace(/\D/g, "").slice(0, MAX);
          onChange(next);
          if (next.length === MAX) onComplete?.();
        }}
        className="absolute inset-0 h-full w-full cursor-text opacity-0"
        style={{ fontSize: 16 }}
      />
      <div
        aria-hidden="true"
        className={cn(
          "flex h-14 items-center justify-center gap-3 rounded-2xl border border-border bg-card/60 px-4 transition-colors",
          disabled && "opacity-50"
        )}
      >
        {Array.from({ length: slots }, (_, i) => (
          <span
            key={i}
            className={cn(
              "h-3.5 w-3.5 rounded-full border transition-all duration-150",
              i < value.length
                ? "scale-110 border-primary bg-primary shadow-[0_0_12px_-2px_var(--primary)]"
                : "border-muted-foreground/40 bg-transparent"
            )}
          />
        ))}
      </div>
    </div>
  );
}
