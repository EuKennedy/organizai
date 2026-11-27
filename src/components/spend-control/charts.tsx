/**
 * Controle de Gastos — gráficos "neon glass".
 * Cores aceitam `ChartColor`:
 *   - number  → hue OKLCH (ex.: SpendGroupMeta.hue), claro/escuro automático
 *   - token   → "accent" | "accent2" | "accent3" | "ok" | "warn" | "bad" | "muted"
 *   - string  → qualquer cor CSS
 * Precisam estar dentro de `.sc-root` (tokens --sc-*).
 */
import { useId, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cn } from "@/lib/utils";

export type ChartColorToken = "accent" | "accent2" | "accent3" | "ok" | "warn" | "bad" | "muted";
export type ChartColor = number | ChartColorToken | (string & {});

const TOKEN_COLOR: Record<ChartColorToken, string> = {
  accent: "var(--sc-neon)",
  accent2: "var(--sc-neon-2)",
  accent3: "var(--sc-neon-3)",
  ok: "var(--sc-ok)",
  warn: "var(--sc-warn)",
  bad: "var(--sc-bad)",
  muted: "var(--sc-track)",
};

const SERIES_FALLBACK: ReadonlyArray<ChartColorToken> = ["accent", "accent2", "accent3"];

function isToken(c: string): c is ChartColorToken {
  return c in TOKEN_COLOR;
}

function resolveColor(color: ChartColor | undefined, fallback: ChartColorToken = "accent"): string {
  if (color == null) return TOKEN_COLOR[fallback];
  if (typeof color === "number") return `oklch(var(--sc-hue-l) var(--sc-hue-c) ${color})`;
  return isToken(color) ? TOKEN_COLOR[color] : color;
}

function useSvgId(prefix: string): string {
  return `${prefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const defaultValueFormatter = (n: number) => BRL.format(n);

const AXIS_TICK = { fontSize: 10, fill: "var(--sc-axis)" } as const;
const EASE = [0.2, 0.8, 0.2, 1] as const;

/** recharts 3 tipa dataKey pelo `data`; as chaves já são validadas nas nossas props. */
type ChartRow = Record<string, unknown>;

function toNumber(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
}

export interface ChartReferenceLine {
  value: number;
  label?: string;
  color?: ChartColor;
}

/** Filtro de brilho; região em userSpaceOnUse pra não sumir em linhas retas. */
function GlowFilter({ id, blur = 4 }: { id: string; blur?: number }) {
  return (
    <filter id={id} filterUnits="userSpaceOnUse" x="-10%" y="-10%" width="120%" height="120%">
      <feGaussianBlur in="SourceGraphic" stdDeviation={blur} result="b" />
      <feColorMatrix in="b" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0.7 0" result="g" />
      <feMerge>
        <feMergeNode in="g" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
  );
}

// ---------------------------------------------------------------------------
// ChartTooltip
// ---------------------------------------------------------------------------
export interface ChartTooltipEntry {
  name?: unknown;
  value?: unknown;
  color?: string;
  dataKey?: unknown;
  payload?: unknown;
}

export interface ChartTooltipProps {
  /** injetados pelo recharts */
  active?: boolean;
  payload?: ReadonlyArray<ChartTooltipEntry>;
  label?: unknown;
  /** seus */
  valueFormatter?: (value: number, entry: ChartTooltipEntry) => string;
  labelFormatter?: (label: string, entries: ReadonlyArray<ChartTooltipEntry>) => ReactNode;
  /** esconde o nome da série (bom pra gráfico de série única) */
  hideName?: boolean;
  /** conteúdo extra abaixo das linhas */
  footer?: (entries: ReadonlyArray<ChartTooltipEntry>) => ReactNode;
}

/** Uso: <Tooltip content={<ChartTooltip valueFormatter={...} />} /> */
export function ChartTooltip({
  active,
  payload,
  label,
  valueFormatter = defaultValueFormatter,
  labelFormatter,
  hideName = false,
  footer,
}: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const rawLabel = label == null ? "" : String(label);
  const heading = labelFormatter ? labelFormatter(rawLabel, payload) : rawLabel;
  return (
    <div className="sc-chart-tooltip">
      {heading !== "" && heading != null && (
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{heading}</p>
      )}
      <ul className="space-y-0.5">
        {payload.map((entry, i) => (
          <li key={`${String(entry.dataKey ?? entry.name ?? "")}-${i}`} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{ background: entry.color ?? "var(--sc-neon)", boxShadow: `0 0 8px ${entry.color ?? "var(--sc-neon)"}` }}
            />
            {!hideName && entry.name != null && (
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{String(entry.name)}</span>
            )}
            <span className="sc-num ml-auto font-semibold">{valueFormatter(toNumber(entry.value), entry)}</span>
          </li>
        ))}
      </ul>
      {footer?.(payload)}
    </div>
  );
}

// ---------------------------------------------------------------------------
// RingGauge
// ---------------------------------------------------------------------------
export interface RingGaugeProps {
  value: number;
  max: number;
  /** px (padrão 160). O SVG encolhe se o pai for menor. */
  size?: number;
  strokeWidth?: number;
  /** cor enquanto dentro do limite (padrão gradiente accent → accent2) */
  color?: ChartColor;
  /** cor quando value > max (padrão "bad") */
  overColor?: ChartColor;
  /** conteúdo central (número, legenda…) */
  children?: ReactNode;
  ariaLabel: string;
  className?: string;
}

export function RingGauge({
  value,
  max,
  size = 160,
  strokeWidth = 12,
  color,
  overColor = "bad",
  children,
  ariaLabel,
  className,
}: RingGaugeProps) {
  const reduce = useReducedMotion();
  const gradId = useSvgId("sc-ring");
  const glowId = useSvgId("sc-ring-glow");
  const safeValue = Number.isFinite(value) ? Math.max(value, 0) : 0;
  const over = max > 0 ? safeValue > max : safeValue > 0;
  const ratio = max > 0 ? Math.min(safeValue / max, 1) : over ? 1 : 0;
  const pad = strokeWidth; // espaço pro glow
  const r = (size - strokeWidth) / 2 - pad / 2;
  const c = size / 2;
  const circumference = 2 * Math.PI * r;
  const from = over ? resolveColor(overColor) : resolveColor(color, "accent");
  const to = over ? resolveColor(overColor) : color == null ? TOKEN_COLOR.accent2 : resolveColor(color);
  const transition = reduce ? { duration: 0 } : { duration: 1.1, ease: EASE };
  const dash = {
    strokeDasharray: circumference,
    initial: reduce ? false : ({ strokeDashoffset: circumference } as const),
    animate: { strokeDashoffset: circumference * (1 - ratio) },
    transition,
  };
  return (
    <div
      role="img"
      aria-label={ariaLabel}
      className={cn("relative mx-auto aspect-square max-w-full shrink-0", className)}
      style={{ width: size }}
    >
      <svg viewBox={`0 0 ${size} ${size}`} className="block size-full -rotate-90" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" style={{ stopColor: from }} />
            <stop offset="100%" style={{ stopColor: to }} />
          </linearGradient>
          <filter id={glowId} filterUnits="userSpaceOnUse" x={0} y={0} width={size} height={size}>
            <feGaussianBlur stdDeviation={strokeWidth * 0.45} />
          </filter>
        </defs>
        <circle cx={c} cy={c} r={r} fill="none" strokeWidth={strokeWidth} style={{ stroke: "var(--sc-track)" }} />
        {ratio > 0 && (
          <>
            <motion.circle
              className="sc-chart-glow"
              cx={c}
              cy={c}
              r={r}
              fill="none"
              stroke={`url(#${gradId})`}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              filter={`url(#${glowId})`}
              {...dash}
            />
            <motion.circle
              cx={c}
              cy={c}
              r={r}
              fill="none"
              stroke={`url(#${gradId})`}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              {...dash}
            />
          </>
        )}
      </svg>
      {children != null && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center text-center"
          style={{ padding: strokeWidth * 2 + 4 }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// NeonAreaChart
// ---------------------------------------------------------------------------
export interface NeonAreaSeries<T extends object> {
  key: keyof T & string;
  label: string;
  /** hue OKLCH (atalho pra color={hue}) */
  hue?: number;
  color?: ChartColor;
  /** linha tracejada sem preenchimento (ex.: ritmo ideal / orçamento) */
  dashed?: boolean;
}

export interface NeonAreaChartProps<T extends object> {
  data: ReadonlyArray<T>;
  series: ReadonlyArray<NeonAreaSeries<T>>;
  xKey: keyof T & string;
  /** px (padrão 220) */
  height?: number;
  referenceLine?: ChartReferenceLine;
  /** formata valores no tooltip e no eixo Y (padrão BRL) */
  valueFormatter?: (value: number) => string;
  /** formata o tick do eixo X */
  xFormatter?: (x: string) => string;
  /** formata o título do tooltip (padrão = xFormatter) */
  tooltipLabelFormatter?: (x: string) => ReactNode;
  showYAxis?: boolean;
  showLegend?: boolean;
  curve?: "monotone" | "linear" | "step";
  ariaLabel: string;
  className?: string;
}

export function NeonAreaChart<T extends object>({
  data,
  series,
  xKey,
  height = 220,
  referenceLine,
  valueFormatter = defaultValueFormatter,
  xFormatter,
  tooltipLabelFormatter,
  showYAxis = false,
  showLegend,
  curve = "monotone",
  ariaLabel,
  className,
}: NeonAreaChartProps<T>) {
  const reduce = useReducedMotion();
  const baseId = useSvgId("sc-area");
  const glowId = `${baseId}-glow`;
  const colors = series.map((s, i) => resolveColor(s.color ?? s.hue, SERIES_FALLBACK[i % SERIES_FALLBACK.length]));
  const legend = showLegend ?? series.length > 1;
  const labelFmt = tooltipLabelFormatter ?? xFormatter;
  return (
    <div className={cn("sc-chart", className)}>
      <div role="img" aria-label={ariaLabel} style={{ height }}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <ComposedChart data={data as unknown as ChartRow[]} margin={{ top: 12, right: 8, bottom: 0, left: showYAxis ? 0 : 8 }}>
            <defs>
              <GlowFilter id={glowId} />
              {series.map((s, i) => (
                <linearGradient key={s.key} id={`${baseId}-f${i}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" style={{ stopColor: colors[i], stopOpacity: 0.42 }} />
                  <stop offset="70%" style={{ stopColor: colors[i], stopOpacity: 0.06 }} />
                  <stop offset="100%" style={{ stopColor: colors[i], stopOpacity: 0 }} />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid vertical={false} stroke="var(--sc-grid)" strokeDasharray="3 5" />
            <XAxis
              dataKey={xKey as string}
              tickLine={false}
              axisLine={false}
              tick={AXIS_TICK}
              tickMargin={8}
              minTickGap={18}
              interval="preserveStartEnd"
              tickFormatter={xFormatter ? (v: unknown) => xFormatter(String(v)) : undefined}
            />
            <YAxis
              hide={!showYAxis}
              width={52}
              tickLine={false}
              axisLine={false}
              tick={AXIS_TICK}
              tickFormatter={(v: unknown) => valueFormatter(toNumber(v))}
            />
            <Tooltip
              cursor={{ stroke: "var(--sc-neon)", strokeOpacity: 0.5, strokeDasharray: "3 4" }}
              content={
                <ChartTooltip
                  valueFormatter={(v) => valueFormatter(v)}
                  labelFormatter={labelFmt ? (l) => labelFmt(l) : undefined}
                  hideName={series.length === 1}
                />
              }
            />
            {referenceLine && (
              <ReferenceLine
                y={referenceLine.value}
                stroke={resolveColor(referenceLine.color, "warn")}
                strokeDasharray="4 4"
                strokeOpacity={0.9}
                ifOverflow="extendDomain"
                label={
                  referenceLine.label
                    ? {
                        value: referenceLine.label,
                        position: "insideTopRight",
                        fontSize: 10,
                        fontWeight: 600,
                        fill: resolveColor(referenceLine.color, "warn"),
                      }
                    : undefined
                }
              />
            )}
            {series.map((s, i) =>
              s.dashed ? null : (
                <Area
                  key={`a-${s.key}`}
                  type={curve}
                  dataKey={s.key as string}
                  stroke="none"
                  fill={`url(#${baseId}-f${i})`}
                  fillOpacity={1}
                  tooltipType="none"
                  legendType="none"
                  activeDot={false}
                  isAnimationActive={!reduce}
                  animationDuration={900}
                />
              ),
            )}
            {series.map((s, i) => (
              <Line
                key={`l-${s.key}`}
                type={curve}
                dataKey={s.key as string}
                name={s.label}
                stroke={colors[i]}
                strokeWidth={s.dashed ? 1.5 : 2.25}
                strokeDasharray={s.dashed ? "5 5" : undefined}
                strokeLinecap="round"
                dot={false}
                activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--background)", fill: colors[i] }}
                filter={s.dashed ? undefined : `url(#${glowId})`}
                isAnimationActive={!reduce}
                animationDuration={900}
              />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {legend && (
        <ul className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[11px] text-muted-foreground">
          {series.map((s, i) => (
            <li key={s.key} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="h-0.5 w-3.5 rounded-full"
                style={{ background: colors[i], boxShadow: `0 0 8px ${colors[i] ?? "transparent"}` }}
              />
              {s.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// NeonBarChart
// ---------------------------------------------------------------------------
export interface NeonBarChartProps<T extends object> {
  data: ReadonlyArray<T>;
  xKey: keyof T & string;
  yKey: keyof T & string;
  /** nome da série no tooltip */
  label?: string;
  /** px (padrão 200) */
  height?: number;
  /** cor por barra (ex.: dia estourado → "bad"). Padrão "accent". */
  color?: ChartColor | ((datum: T, index: number) => ChartColor);
  /** x da barra destacada; as outras ficam esmaecidas */
  activeX?: string | number | null;
  referenceLine?: ChartReferenceLine;
  onBarClick?: (datum: T, index: number) => void;
  valueFormatter?: (value: number) => string;
  xFormatter?: (x: string) => string;
  tooltipLabelFormatter?: (x: string) => ReactNode;
  showYAxis?: boolean;
  /** largura máx. da barra em px (padrão 28) */
  maxBarSize?: number;
  ariaLabel: string;
  className?: string;
}

export function NeonBarChart<T extends object>({
  data,
  xKey,
  yKey,
  label,
  height = 200,
  color = "accent",
  activeX,
  referenceLine,
  onBarClick,
  valueFormatter = defaultValueFormatter,
  xFormatter,
  tooltipLabelFormatter,
  showYAxis = false,
  maxBarSize = 28,
  ariaLabel,
  className,
}: NeonBarChartProps<T>) {
  const reduce = useReducedMotion();
  const baseId = useSvgId("sc-bar");
  const colors = data.map((d, i) => resolveColor(typeof color === "function" ? color(d, i) : color));
  const uniqueColors = Array.from(new Set(colors));
  const gradientOf = (c: string) => `${baseId}-g${uniqueColors.indexOf(c)}`;
  const labelFmt = tooltipLabelFormatter ?? xFormatter;
  const refColor = resolveColor(referenceLine?.color, "warn");
  return (
    <div
      role={onBarClick ? "group" : "img"}
      aria-label={ariaLabel}
      className={cn("sc-chart", className)}
      style={{ height }}
    >
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <BarChart
          data={data as unknown as ChartRow[]}
          margin={{ top: 14, right: 8, bottom: 0, left: showYAxis ? 0 : 8 }}
          barCategoryGap="22%"
        >
          <defs>
            {uniqueColors.map((c, i) => (
              <linearGradient key={c} id={`${baseId}-g${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" style={{ stopColor: c, stopOpacity: 1 }} />
                <stop offset="100%" style={{ stopColor: c, stopOpacity: 0.38 }} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid vertical={false} stroke="var(--sc-grid)" strokeDasharray="3 5" />
          <XAxis
            dataKey={xKey as string}
            tickLine={false}
            axisLine={false}
            tick={AXIS_TICK}
            tickMargin={8}
            minTickGap={6}
            interval="preserveStartEnd"
            tickFormatter={xFormatter ? (v: unknown) => xFormatter(String(v)) : undefined}
          />
          <YAxis
            hide={!showYAxis}
            width={52}
            tickLine={false}
            axisLine={false}
            tick={AXIS_TICK}
            tickFormatter={(v: unknown) => valueFormatter(toNumber(v))}
          />
          <Tooltip
            cursor={{ fill: "var(--sc-neon-soft)", radius: 8 }}
            content={
              <ChartTooltip
                valueFormatter={(v) => valueFormatter(v)}
                labelFormatter={labelFmt ? (l) => labelFmt(l) : undefined}
                hideName={!label}
              />
            }
          />
          <Bar
            dataKey={yKey as string}
            name={label}
            radius={[6, 6, 2, 2]}
            maxBarSize={maxBarSize}
            minPointSize={2}
            isAnimationActive={!reduce}
            animationDuration={700}
            cursor={onBarClick ? "pointer" : undefined}
            onClick={
              onBarClick
                ? (_entry: unknown, index: number) => {
                    const datum = data[index];
                    if (datum !== undefined) onBarClick(datum, index);
                  }
                : undefined
            }
          >
            {data.map((d, i) => {
              const c = colors[i] ?? TOKEN_COLOR.accent;
              const dimmed = activeX != null && String(d[xKey]) !== String(activeX);
              return (
                <Cell
                  key={`${String(d[xKey])}-${i}`}
                  fill={`url(#${gradientOf(c)})`}
                  fillOpacity={dimmed ? 0.35 : 1}
                  stroke={c}
                  strokeOpacity={dimmed ? 0.25 : 0.9}
                  strokeWidth={1}
                />
              );
            })}
          </Bar>
          {referenceLine && (
            <ReferenceLine
              y={referenceLine.value}
              stroke={refColor}
              strokeDasharray="4 4"
              strokeOpacity={0.9}
              ifOverflow="extendDomain"
              label={
                referenceLine.label
                  ? { value: referenceLine.label, position: "insideTopRight", fontSize: 10, fontWeight: 600, fill: refColor }
                  : undefined
              }
            />
          )}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// NeonDonut
// ---------------------------------------------------------------------------
export interface NeonDonutSlice {
  key: string;
  label: string;
  value: number;
  /** hue OKLCH (atalho pra color={hue}) */
  hue?: number;
  color?: ChartColor;
}

export interface NeonDonutProps {
  data: ReadonlyArray<NeonDonutSlice>;
  /** px (padrão 200); encolhe se o pai for menor */
  size?: number;
  /** espessura do anel, 0–1 do raio (padrão 0.3) */
  thickness?: number;
  /** conteúdo central (total, legenda…) */
  children?: ReactNode;
  /** fatia destacada; as outras ficam esmaecidas */
  activeKey?: string | null;
  onSliceClick?: (slice: NeonDonutSlice) => void;
  valueFormatter?: (value: number) => string;
  ariaLabel: string;
  className?: string;
}

export function NeonDonut({
  data,
  size = 200,
  thickness = 0.3,
  children,
  activeKey,
  onSliceClick,
  valueFormatter = defaultValueFormatter,
  ariaLabel,
  className,
}: NeonDonutProps) {
  const reduce = useReducedMotion();
  const glowId = useSvgId("sc-donut-glow");
  const slices = data.filter((d) => Number.isFinite(d.value) && d.value > 0);
  const total = slices.reduce((sum, d) => sum + d.value, 0);
  const inner = `${Math.round((1 - Math.min(Math.max(thickness, 0.1), 0.9)) * 100)}%`;
  return (
    <div
      role={onSliceClick ? "group" : "img"}
      aria-label={ariaLabel}
      className={cn("sc-chart relative mx-auto aspect-square max-w-full shrink-0", className)}
      style={{ width: size }}
    >
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <PieChart margin={{ top: 6, right: 6, bottom: 6, left: 6 }}>
          <defs>
            <GlowFilter id={glowId} blur={3} />
          </defs>
          {/* trilho (aparece inteiro quando não há dados) */}
          <Pie
            data={[{ value: 1 }]}
            dataKey="value"
            innerRadius={inner}
            outerRadius="100%"
            stroke="none"
            fill="var(--sc-track)"
            isAnimationActive={false}
            tooltipType="none"
            legendType="none"
          />
          {total > 0 && (
            <Pie
              data={slices as NeonDonutSlice[]}
              dataKey="value"
              nameKey="label"
              innerRadius={inner}
              outerRadius="100%"
              startAngle={90}
              endAngle={-270}
              paddingAngle={slices.length > 1 ? 3 : 0}
              cornerRadius={slices.length > 1 ? 6 : 0}
              stroke="none"
              filter={`url(#${glowId})`}
              isAnimationActive={!reduce}
              animationDuration={800}
              cursor={onSliceClick ? "pointer" : undefined}
              onClick={
                onSliceClick
                  ? (_entry: unknown, index: number) => {
                      const slice = slices[index];
                      if (slice) onSliceClick(slice);
                    }
                  : undefined
              }
            >
              {slices.map((s) => (
                <Cell
                  key={s.key}
                  fill={resolveColor(s.color ?? s.hue)}
                  fillOpacity={activeKey != null && activeKey !== s.key ? 0.3 : 1}
                />
              ))}
            </Pie>
          )}
          {total > 0 && (
            <Tooltip
              content={
                <ChartTooltip
                  valueFormatter={(v) => `${valueFormatter(v)} · ${Math.round((v / total) * 100)}%`}
                />
              }
            />
          )}
        </PieChart>
      </ResponsiveContainer>
      {children != null && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-[22%] text-center">
          {children}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sparkline
// ---------------------------------------------------------------------------
export interface SparklineProps {
  data: ReadonlyArray<number>;
  color?: ChartColor;
  /** px (padrão 36). Largura = 100% do pai. */
  height?: number;
  /** preenche a área sob a linha (padrão true) */
  fill?: boolean;
  /** se omitido, o SVG é decorativo (aria-hidden) */
  ariaLabel?: string;
  className?: string;
}

export function Sparkline({ data, color, height = 36, fill = true, ariaLabel, className }: SparklineProps) {
  const gradId = useSvgId("sc-spark");
  const stroke = resolveColor(color);
  const W = 100;
  const pad = 3;
  const values = data.filter((n) => Number.isFinite(n));
  const min = Math.min(...values, 0);
  const max = Math.max(...values, 0);
  const span = max - min || 1;
  const step = values.length > 1 ? W / (values.length - 1) : 0;
  const points = values.map((v, i) => {
    const x = values.length > 1 ? i * step : W / 2;
    const y = pad + (1 - (v - min) / span) * (height - pad * 2);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  const line = points.length > 1 ? `M${points.join(" L")}` : "";
  const area = line ? `${line} L${W},${height} L0,${height} Z` : "";
  return (
    <svg
      viewBox={`0 0 ${W} ${height}`}
      preserveAspectRatio="none"
      role={ariaLabel ? "img" : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      className={cn("block w-full overflow-visible", className)}
      style={{ height }}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: stroke, stopOpacity: 0.35 }} />
          <stop offset="100%" style={{ stopColor: stroke, stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      {line ? (
        <>
          {fill && <path d={area} fill={`url(#${gradId})`} />}
          <path
            d={line}
            fill="none"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            style={{ stroke, filter: `drop-shadow(0 0 3px ${stroke})` }}
          />
        </>
      ) : (
        <line
          x1={0}
          x2={W}
          y1={height / 2}
          y2={height / 2}
          strokeWidth={1}
          strokeDasharray="2 4"
          vectorEffect="non-scaling-stroke"
          style={{ stroke: "var(--sc-track)" }}
        />
      )}
    </svg>
  );
}
