import { useCallback, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Heart,
  LayoutDashboard,
  Loader2,
  PartyPopper,
  Radar,
  ReceiptText,
  RefreshCw,
  Settings2,
  Target,
} from "lucide-react";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { buildMonthSummary, listAvailableMonths, monthLabel } from "@/lib/spend-control/engine";
import type { SectionProps, SpendControlApi, SpendTab } from "@/lib/spend-control/types";
import { GlassAmbient, GlassSkeleton, GlassTabs, type GlassTabItem } from "./glass";
import { DaySheet } from "./day-sheet";
import { SpendSettingsDialog } from "./settings-dialog";
import { OverviewSection } from "./sections/overview";
import { DailySection } from "./sections/daily";
import { StatementSection } from "./sections/statement";
import { RelationshipSection } from "./sections/relationship";
import { LeisureSection } from "./sections/leisure";
import { RadarSection } from "./sections/radar";
import { CardsSection } from "./sections/cards";
import { GoalsSection } from "./sections/goals";

const TAB_PARAM = "aba";
const MONTH_PARAM = "mes";

const TABS: ReadonlyArray<{ value: SpendTab; label: string; icon: ReactNode }> = [
  { value: "overview", label: "Visão geral", icon: <LayoutDashboard className="size-4" aria-hidden /> },
  { value: "daily", label: "Dia a dia", icon: <CalendarDays className="size-4" aria-hidden /> },
  { value: "statement", label: "Extrato", icon: <ReceiptText className="size-4" aria-hidden /> },
  { value: "relationship", label: "Relacionamento", icon: <Heart className="size-4" aria-hidden /> },
  { value: "leisure", label: "Lazer", icon: <PartyPopper className="size-4" aria-hidden /> },
  { value: "radar", label: "Radar", icon: <Radar className="size-4" aria-hidden /> },
  { value: "cards", label: "Contas e faturas", icon: <CreditCard className="size-4" aria-hidden /> },
  { value: "goals", label: "Metas", icon: <Target className="size-4" aria-hidden /> },
];

function parseTab(raw: string | null): SpendTab {
  return TABS.find((t) => t.value === raw)?.value ?? "overview";
}

function isMonth(raw: string | null): raw is string {
  return raw !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw);
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Section({ tab, bankSlot, ...props }: SectionProps & { tab: SpendTab; bankSlot?: ReactNode }) {
  switch (tab) {
    case "overview":
      return <OverviewSection {...props} />;
    case "daily":
      return <DailySection {...props} />;
    case "statement":
      return <StatementSection {...props} />;
    case "relationship":
      return <RelationshipSection {...props} />;
    case "leisure":
      return <LeisureSection {...props} />;
    case "radar":
      return <RadarSection {...props} />;
    case "cards":
      return <CardsSection {...props} bankSlot={bankSlot} />;
    case "goals":
      return <GoalsSection {...props} />;
  }
}

const iconBtn =
  "sc-glass-lite inline-flex size-10 shrink-0 items-center justify-center rounded-full text-foreground/80 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-[var(--sc-neon-glow)] disabled:pointer-events-none disabled:opacity-40";

const BLEED = { "--sc-bleed-x": "1rem", "--sc-bleed-y": "1.5rem" } as CSSProperties;

export interface SpendControlViewProps {
  api: SpendControlApi;
  /** Bloco de bancos conectados (só na página real; a prévia não tem Supabase). */
  bankSlot?: ReactNode;
  /** Botões extras no cabeçalho (ex.: bloquear o cofre). */
  headerExtra?: ReactNode;
}

export function SpendControlView({ api, bankSlot, headerExtra }: SpendControlViewProps) {
  const reduce = useReducedMotion();
  const [params, setParams] = useSearchParams();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [openDate, setOpenDate] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const todayMonth = api.input.today.slice(0, 7);
  const rawMonth = params.get(MONTH_PARAM);
  const month = isMonth(rawMonth) ? rawMonth : todayMonth;
  const tab = parseTab(params.get(TAB_PARAM));

  const months = useMemo(() => {
    const list = listAvailableMonths(api.input);
    if (!list.includes(month)) list.push(month);
    // Mês que vem sempre disponível, pra planejar lazer/orçamento antes.
    const [ty, tm] = todayMonth.split("-").map(Number);
    if (ty && tm) {
      const next = tm === 12 ? `${ty + 1}-01` : `${ty}-${String(tm + 1).padStart(2, "0")}`;
      if (!list.includes(next)) list.push(next);
    }
    return list.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  }, [api.input, month, todayMonth]);

  const summary = useMemo(() => buildMonthSummary(api.input, month), [api.input, month]);

  const setMonth = useCallback(
    (next: string) => {
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          if (next === todayMonth) p.delete(MONTH_PARAM);
          else p.set(MONTH_PARAM, next);
          return p;
        },
        { replace: true },
      );
    },
    [setParams, todayMonth],
  );

  const setTab = useCallback(
    (next: SpendTab) => {
      setParams((prev) => {
        const p = new URLSearchParams(prev);
        if (next === "overview") p.delete(TAB_PARAM);
        else p.set(TAB_PARAM, next);
        return p;
      });
    },
    [setParams],
  );

  const openDay = useCallback(
    (date: string) => {
      const dateMonth = date.slice(0, 7);
      if (isMonth(dateMonth) && dateMonth !== month) setMonth(dateMonth);
      setOpenDate(date);
      setSheetOpen(true);
    },
    [month, setMonth],
  );

  const closeDay = useCallback(() => setSheetOpen(false), []);

  // Sempre do summary ATUAL, pra refletir cada mutation feita dentro do sheet.
  const openDaySummary = useMemo(
    () => (openDate === null ? null : (summary.days.find((d) => d.date === openDate) ?? null)),
    [summary.days, openDate],
  );

  const handleSync = async () => {
    try {
      await api.syncBank();
      toast.success("Banco sincronizado");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não deu pra sincronizar agora");
    }
  };

  const idx = months.indexOf(month);
  const older = idx >= 0 ? months[idx + 1] : undefined;
  const newer = idx > 0 ? months[idx - 1] : undefined;

  const pending = summary.daily.pending.length;
  const tabItems: GlassTabItem<SpendTab>[] = TABS.map((t) => (t.value === "daily" ? { ...t, badge: pending } : t));

  return (
    <div className="sc-root relative isolate min-w-0" style={BLEED}>
      <GlassAmbient />

      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-[var(--sc-neon-ink)] opacity-80">
            Controle de Gastos
          </p>
          <h1 className="mt-1.5 text-3xl font-semibold leading-[1.05] tracking-tight text-balance sm:text-4xl">
            Cada real <em className="sc-neon-text font-serif font-normal italic">no seu lugar</em>
          </h1>
          <p className="mt-2 max-w-md text-sm text-muted-foreground">
            O dia, o mês, a gente e as metas — tudo num painel só.
          </p>
        </div>

        <div className="flex min-w-0 items-center gap-2">
          {headerExtra}
          <button
            type="button"
            className={iconBtn}
            onClick={() => older && setMonth(older)}
            disabled={!older}
            aria-label="Mês anterior"
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <Select value={month} onValueChange={setMonth}>
            <SelectTrigger
              aria-label="Mês"
              className="sc-glass-lite !h-10 min-w-0 flex-1 rounded-full border-[var(--sc-glass-border)] px-4 text-sm font-medium sm:w-48 sm:flex-none"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {months.map((m) => (
                <SelectItem key={m} value={m}>
                  {capitalize(monthLabel(m))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <button
            type="button"
            className={iconBtn}
            onClick={() => newer && setMonth(newer)}
            disabled={!newer}
            aria-label="Próximo mês"
          >
            <ChevronRight className="size-4" aria-hidden />
          </button>
          {api.hasBankConnection && (
            <button
              type="button"
              className={iconBtn}
              onClick={handleSync}
              disabled={api.syncing}
              aria-label={api.syncing ? "Sincronizando banco" : "Sincronizar banco"}
            >
              {api.syncing ? (
                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <RefreshCw className="size-4" aria-hidden />
              )}
            </button>
          )}
          <button
            type="button"
            className={iconBtn}
            onClick={() => setSettingsOpen(true)}
            aria-label="Ajustes do controle"
          >
            <Settings2 className="size-4" aria-hidden />
          </button>
        </div>
      </header>

      <GlassTabs items={tabItems} value={tab} onChange={setTab} label="Seções do controle de gastos" className="mt-5" />

      <div className="mt-5 min-w-0 sm:mt-6" role="tabpanel" aria-label={TABS.find((t) => t.value === tab)?.label}>
        {api.loading ? (
          <div className="space-y-4" aria-busy="true" aria-label="Carregando">
            <GlassSkeleton className="h-44" />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <GlassSkeleton className="h-24" />
              <GlassSkeleton className="h-24" />
              <GlassSkeleton className="h-24" />
              <GlassSkeleton className="h-24" />
            </div>
            <GlassSkeleton className="h-64" />
          </div>
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`${tab}:${month}`}
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
              transition={{ duration: reduce ? 0.12 : 0.22, ease: [0.22, 1, 0.36, 1] }}
              className={cn("min-w-0")}
            >
              <Section
                tab={tab}
                summary={summary}
                api={api}
                month={month}
                onOpenDay={openDay}
                onNavigate={setTab}
                bankSlot={bankSlot}
              />
            </motion.div>
          </AnimatePresence>
        )}
      </div>

      <DaySheet day={openDaySummary} api={api} open={sheetOpen} onClose={closeDay} />
      <SpendSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        api={api}
        month={month}
        summary={summary}
      />
    </div>
  );
}
