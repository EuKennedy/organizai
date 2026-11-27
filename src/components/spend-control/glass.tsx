/**
 * Controle de Gastos — primitivas "liquid glass + neon".
 * Estilos: bloco `spend-control` no fim de src/index.css (classes `sc-*`).
 * Os tokens --sc-* só existem dentro de um wrapper `.sc-root`.
 */
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { animate, motion, useMotionValue, useMotionValueEvent, useReducedMotion } from "framer-motion";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

export type GlassTone = "default" | "tint" | "strong";
export type GlassGlow = "ok" | "warn" | "bad" | "accent";
export type StatusTone = "ok" | "warn" | "bad" | "neutral" | "accent";

const EASE = [0.2, 0.8, 0.2, 1] as const;

const TONE_CLASS: Record<GlassTone, string> = {
  default: "",
  tint: "sc-glass-tint",
  strong: "sc-glass-strong",
};

const GLOW_CLASS: Record<GlassGlow, string> = {
  ok: "sc-glow-ok",
  warn: "sc-glow-warn",
  bad: "sc-glow-bad",
  accent: "sc-glow-accent",
};

const STATUS_TEXT: Record<StatusTone, string> = {
  ok: "text-[var(--sc-ok)]",
  warn: "text-[var(--sc-warn)]",
  bad: "text-[var(--sc-bad)]",
  neutral: "text-muted-foreground",
  accent: "text-[var(--sc-neon-ink)]",
};

function glassClass(tone: GlassTone, interactive: boolean, glow: GlassGlow | undefined, className?: string) {
  return cn(
    "sc-glass block w-full min-w-0",
    TONE_CLASS[tone],
    interactive && "sc-glass-interactive",
    glow && GLOW_CLASS[glow],
    className,
  );
}

// ---------------------------------------------------------------------------
// GlassAmbient
// ---------------------------------------------------------------------------
export interface GlassAmbientProps {
  className?: string;
}

/** Fundo animado. Coloque como 1º filho de um wrapper `sc-root relative isolate`. */
export function GlassAmbient({ className }: GlassAmbientProps) {
  return <div aria-hidden="true" className={cn("sc-ambient", className)} />;
}

// ---------------------------------------------------------------------------
// GlassCard
// ---------------------------------------------------------------------------
interface GlassCardOwnProps {
  tone?: GlassTone;
  /** hover/active lift + sheen. Em `as="button"` já vem ligado. */
  interactive?: boolean;
  glow?: GlassGlow;
  className?: string;
  children?: ReactNode;
}

export type GlassCardProps =
  | (GlassCardOwnProps & { as?: "div" } & Omit<HTMLAttributes<HTMLDivElement>, "className" | "children">)
  | (GlassCardOwnProps & { as: "button" } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children">);

export function GlassCard(props: GlassCardProps) {
  if (props.as === "button") {
    const { as: _as, tone = "default", interactive = true, glow, className, children, type, ...rest } = props;
    void _as;
    return (
      <button type={type ?? "button"} className={glassClass(tone, interactive, glow, className)} {...rest}>
        {children}
      </button>
    );
  }
  const { as: _as, tone = "default", interactive = false, glow, className, children, ...rest } = props;
  void _as;
  return (
    <div className={glassClass(tone, interactive, glow, className)} {...rest}>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// SectionTitle
// ---------------------------------------------------------------------------
export interface SectionTitleProps {
  eyebrow?: string;
  title: ReactNode;
  /** Trecho final em serif itálico neon. Ex.: title="Gasto do" accent="dia" */
  accent?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  as?: "h2" | "h3";
  className?: string;
}

export function SectionTitle({ eyebrow, title, accent, description, action, as = "h2", className }: SectionTitleProps) {
  const Heading = as;
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-x-3 gap-y-2", className)}>
      <div className="min-w-0 flex-1">
        {eyebrow && (
          <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-[var(--sc-neon-ink)] opacity-80">
            {eyebrow}
          </p>
        )}
        <Heading
          className={cn(
            "font-semibold leading-tight tracking-tight text-balance",
            eyebrow && "mt-1",
            as === "h2" ? "text-xl sm:text-2xl" : "text-base sm:text-lg",
          )}
        >
          {title}
          {accent != null && (
            <>
              {" "}
              <em className="sc-neon-text font-serif font-normal italic">{accent}</em>
            </>
          )}
        </Heading>
        {description && <p className="mt-1 text-xs text-muted-foreground sm:text-sm">{description}</p>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// NeonNumber
// ---------------------------------------------------------------------------
export interface NeonNumberProps {
  value: number;
  /** "brl" (padrão) = R$ 1.234,56 · "number" = 1.234 · "percent" = 12% (value 12 → 12%) */
  format?: "brl" | "number" | "percent";
  /** casas decimais (brl: 2, number/percent: 0) */
  decimals?: number;
  prefix?: string;
  suffix?: string;
  /** segundos */
  duration?: number;
  /** brilho neon no accent (padrão true) */
  glow?: boolean;
  className?: string;
}

export function NeonNumber({
  value,
  format = "brl",
  decimals,
  prefix = "",
  suffix = "",
  duration = 0.9,
  glow = true,
  className,
}: NeonNumberProps) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const safe = Number.isFinite(value) ? value : 0;
  const mv = useMotionValue(0);

  const fmt = useMemo(() => {
    const digits = decimals ?? (format === "brl" ? 2 : 0);
    const nf = new Intl.NumberFormat(
      "pt-BR",
      format === "brl"
        ? { style: "currency", currency: "BRL", minimumFractionDigits: digits, maximumFractionDigits: digits }
        : { minimumFractionDigits: digits, maximumFractionDigits: digits },
    );
    return (n: number) => `${prefix}${nf.format(n)}${format === "percent" ? "%" : ""}${suffix}`;
  }, [format, decimals, prefix, suffix]);

  const finalText = fmt(safe);

  useMotionValueEvent(mv, "change", (latest) => {
    if (ref.current) ref.current.textContent = fmt(latest);
  });

  // Antes do paint: mostra o valor de partida pra não piscar o valor final.
  useLayoutEffect(() => {
    if (reduce) {
      mv.jump(safe);
      if (ref.current) ref.current.textContent = fmt(safe);
      return;
    }
    if (ref.current) ref.current.textContent = fmt(mv.get());
  }, [reduce, safe, fmt, mv]);

  useEffect(() => {
    if (reduce) return;
    const controls = animate(mv, safe, { duration, ease: EASE });
    return () => controls.stop();
  }, [reduce, safe, duration, mv]);

  return (
    <span className={cn("sc-num inline-block whitespace-nowrap", glow && "sc-neon-text", className)}>
      <span ref={ref} aria-hidden="true">
        {finalText}
      </span>
      <span className="sr-only">{finalText}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// StatTile
// ---------------------------------------------------------------------------
export interface StatTileTrend {
  direction: "up" | "down" | "flat";
  label: string;
  /** cor do trend (gasto subindo = "bad"). Padrão: neutral */
  tone?: StatusTone;
}

export interface StatTileProps {
  label: string;
  /** string/number já formatado ou um <NeonNumber /> */
  value: ReactNode;
  sub?: ReactNode;
  icon?: ReactNode;
  trend?: StatTileTrend;
  tone?: GlassTone;
  glow?: GlassGlow;
  /** se passado, o tile vira <button> */
  onClick?: () => void;
  className?: string;
}

export function StatTile({ label, value, sub, icon, trend, tone = "default", glow, onClick, className }: StatTileProps) {
  const TrendIcon = trend?.direction === "up" ? ArrowUpRight : trend?.direction === "down" ? ArrowDownRight : Minus;
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          {label}
        </p>
        {icon && (
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--sc-neon-soft)] text-[var(--sc-neon-ink)] [&_svg]:size-4"
          >
            {icon}
          </span>
        )}
      </div>
      <div className="sc-num mt-2 min-w-0 text-[clamp(1.05rem,5.2vw,1.5rem)] font-semibold leading-tight break-words sm:text-[clamp(1.05rem,2vw,1.75rem)]">{value}</div>
      {(sub || trend) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {trend && (
            <span className={cn("inline-flex items-center gap-0.5 font-semibold", STATUS_TEXT[trend.tone ?? "neutral"])}>
              <TrendIcon aria-hidden="true" className="size-3.5" />
              {trend.label}
            </span>
          )}
          {sub && <span className="min-w-0">{sub}</span>}
        </div>
      )}
    </>
  );
  const cls = cn("p-4", className);
  if (onClick) {
    return (
      <GlassCard as="button" tone={tone} glow={glow} onClick={onClick} className={cls}>
        {body}
      </GlassCard>
    );
  }
  return (
    <GlassCard tone={tone} glow={glow} className={cls}>
      {body}
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// GlassBadge / StatusPill
// ---------------------------------------------------------------------------
export interface GlassBadgeProps {
  tone?: StatusTone;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function GlassBadge({ tone = "neutral", icon, children, className }: GlassBadgeProps) {
  return (
    <span data-tone={tone} className={cn("sc-pill", className)}>
      {icon && (
        <span aria-hidden="true" className="inline-flex [&_svg]:size-3">
          {icon}
        </span>
      )}
      {children}
    </span>
  );
}

export interface StatusPillProps {
  tone: StatusTone;
  children: ReactNode;
  /** bolinha luminosa à esquerda (padrão true) */
  dot?: boolean;
  className?: string;
}

export function StatusPill({ tone, children, dot = true, className }: StatusPillProps) {
  return (
    <span data-tone={tone} className={cn("sc-pill", className)}>
      {dot && <span aria-hidden="true" className="sc-pill-dot" />}
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------
// ProgressBar
// ---------------------------------------------------------------------------
export interface ProgressBarProps {
  value: number;
  max: number;
  /** cor do preenchimento enquanto dentro do limite (padrão "accent") */
  tone?: "accent" | "ok" | "warn" | "bad";
  /** cor quando value > max (padrão "bad"). Passe null pra não trocar. */
  overTone?: "warn" | "bad" | null;
  size?: "sm" | "md" | "lg";
  /** risco vertical numa posição (mesma unidade de value), ex.: ritmo esperado do mês */
  marker?: number;
  /** aria-label (obrigatório pra leitor de tela) */
  label: string;
  /** texto lido pelo leitor de tela, ex.: "R$ 800 de R$ 1.500" */
  valueText?: string;
  className?: string;
}

export function ProgressBar({
  value,
  max,
  tone = "accent",
  overTone = "bad",
  size = "md",
  marker,
  label,
  valueText,
  className,
}: ProgressBarProps) {
  const reduce = useReducedMotion();
  const safeMax = max > 0 ? max : 0;
  const safeValue = Number.isFinite(value) ? Math.max(value, 0) : 0;
  const over = safeMax > 0 ? safeValue > safeMax : safeValue > 0;
  const pct = safeMax > 0 ? Math.min(safeValue / safeMax, 1) * 100 : over ? 100 : 0;
  const markerPct = marker != null && safeMax > 0 ? Math.min(Math.max(marker / safeMax, 0), 1) * 100 : null;
  const effectiveTone = over && overTone ? overTone : tone;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={Math.min(safeValue, safeMax)}
      aria-valuetext={valueText}
      data-tone={effectiveTone}
      data-size={size}
      data-over={over || undefined}
      className={cn("sc-progress", className)}
    >
      <motion.span
        className="sc-progress-fill"
        initial={reduce ? false : { width: "0%" }}
        animate={{ width: `${pct}%` }}
        transition={reduce ? { duration: 0 } : { duration: 0.8, ease: EASE }}
      />
      {markerPct != null && <span aria-hidden="true" className="sc-progress-marker" style={{ left: `${markerPct}%` }} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// EmptyGlass
// ---------------------------------------------------------------------------
export interface EmptyGlassProps {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  /** versão menor, pra usar dentro de outro card (sem vidro próprio) */
  compact?: boolean;
  className?: string;
}

export function EmptyGlass({ icon, title, description, action, compact = false, className }: EmptyGlassProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center text-center",
        compact ? "px-3 py-6" : "sc-glass sc-glass-tint px-5 py-10 sm:py-12",
        className,
      )}
    >
      {icon && (
        <span
          aria-hidden="true"
          className={cn(
            "sc-neon-ring flex items-center justify-center rounded-full bg-[var(--sc-neon-soft)] text-[var(--sc-neon-ink)]",
            compact ? "size-11 [&_svg]:size-5" : "size-14 [&_svg]:size-6",
          )}
        >
          {icon}
        </span>
      )}
      <p className={cn("font-semibold tracking-tight text-balance", icon && "mt-4", compact ? "text-sm" : "text-lg")}>
        {title}
      </p>
      {description && (
        <p className={cn("mt-1.5 max-w-sm text-muted-foreground text-pretty", compact ? "text-xs" : "text-sm")}>
          {description}
        </p>
      )}
      {action && <div className="mt-5 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// GlassTabs
// ---------------------------------------------------------------------------
export interface GlassTabItem<T extends string = string> {
  value: T;
  label: string;
  icon?: ReactNode;
  /** contador/alerta (ex.: dias pra justificar). 0/undefined não aparece. */
  badge?: number | string;
}

export interface GlassTabsProps<T extends string = string> {
  items: ReadonlyArray<GlassTabItem<T>>;
  value: T;
  onChange: (value: T) => void;
  /** aria-label do tablist */
  label?: string;
  className?: string;
}

export function GlassTabs<T extends string = string>({ items, value, onChange, label, className }: GlassTabsProps<T>) {
  const layoutId = useId();
  const reduce = useReducedMotion();

  const select = (item: GlassTabItem<T>, el: HTMLElement | null) => {
    if (item.value !== value) onChange(item.value);
    el?.scrollIntoView({ inline: "center", block: "nearest", behavior: reduce ? "auto" : "smooth" });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (dir === 0 || items.length === 0) return;
    e.preventDefault();
    const current = items.findIndex((i) => i.value === value);
    const next = items[(Math.max(current, 0) + dir + items.length) % items.length];
    if (!next) return;
    const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    const el = buttons[items.indexOf(next)] ?? null;
    el?.focus();
    select(next, el);
  };

  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className={cn("sc-tabs", className)}>
      {items.map((item) => {
        const selected = item.value === value;
        const hasBadge = item.badge != null && item.badge !== 0 && item.badge !== "";
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={(e) => select(item, e.currentTarget)}
            className="sc-tab"
          >
            {selected && (
              <motion.span
                layoutId={layoutId}
                aria-hidden="true"
                className="sc-tab-indicator"
                transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 36 }}
              />
            )}
            {item.icon && (
              <span aria-hidden="true" className="inline-flex [&_svg]:size-4">
                {item.icon}
              </span>
            )}
            <span>{item.label}</span>
            {hasBadge && <span className="sc-tab-badge">{item.badge}</span>}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// IconToggle
// ---------------------------------------------------------------------------
export interface IconToggleProps {
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  /** aria-label, ex.: "Marcar como gasto do relacionamento" */
  label: string;
  /** ícone (lucide). Dica: use fill="currentColor" quando pressed. */
  children: ReactNode;
  /** cor do estado ligado (padrão "accent") */
  tone?: "accent" | "ok" | "warn" | "bad";
  disabled?: boolean;
  className?: string;
}

export function IconToggle({
  pressed,
  onPressedChange,
  label,
  children,
  tone = "accent",
  disabled,
  className,
}: IconToggleProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      disabled={disabled}
      data-tone={tone}
      onClick={(e) => {
        e.stopPropagation();
        onPressedChange(!pressed);
      }}
      className={cn("sc-icon-toggle [&_svg]:size-[18px]", className)}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// GlassSkeleton
// ---------------------------------------------------------------------------
export interface GlassSkeletonProps {
  /** tamanho via classes, ex.: "h-24 w-full" (padrão h-20 w-full) */
  className?: string;
}

export function GlassSkeleton({ className }: GlassSkeletonProps) {
  return <div aria-hidden="true" className={cn("sc-skeleton h-20 w-full", className)} />;
}
