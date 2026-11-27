import { useCallback, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  CalendarDays,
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
import { cn } from "@/lib/utils";
import { buildSummary, monthRange } from "@/lib/spend-control/engine";
import { readAccounts, readRange, writeAccounts, writeRange } from "@/lib/spend-control/period";
import type { AccountFilter, SectionProps, SpendControlApi, SpendRange, SpendTab } from "@/lib/spend-control/types";
import { PeriodPicker } from "./period-picker";
import { AccountFilterBar } from "./account-filter";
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

  const today = api.input.today;
  const range = useMemo(() => readRange(params, today), [params, today]);
  const accounts = useMemo(() => readAccounts(params), [params]);
  const tab = parseTab(params.get(TAB_PARAM));

  const summary = useMemo(() => buildSummary(api.input, { range, accounts }), [api.input, range, accounts]);
  const month = summary.month;

  const setRange = useCallback(
    (next: SpendRange) => setParams((prev) => writeRange(prev, next, today), { replace: true }),
    [setParams, today],
  );

  const setAccounts = useCallback(
    (next: AccountFilter | null) => setParams((prev) => writeAccounts(prev, next), { replace: true }),
    [setParams],
  );

  const hasManual = useMemo(
    () => api.input.transactions.some((t) => !t.bank_account_id),
    [api.input.transactions],
  );
  // Fechamento da fatura aberta (pro atalho "Ciclo da fatura"), sem depender do filtro.
  const closingDate = useMemo(
    () => buildSummary(api.input, { range: monthRange(today.slice(0, 7)) }).invoices.find((i) => i.closingDate)?.closingDate ?? null,
    [api.input, today],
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
      if (date < range.from || date > range.to) setRange(monthRange(date.slice(0, 7)));
      setOpenDate(date);
      setSheetOpen(true);
    },
    [range, setRange],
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
            O dia, o período que você escolher, a gente e as metas — tudo num painel só.
          </p>
        </div>

        <div className="flex min-w-0 items-center gap-2">
          {headerExtra}
          <PeriodPicker range={range} onChange={setRange} today={today} closingDate={closingDate} />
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

      <div className="mt-4">
        <AccountFilterBar accounts={api.input.accounts} hasManual={hasManual} value={accounts} onChange={setAccounts} />
      </div>

      <GlassTabs items={tabItems} value={tab} onChange={setTab} label="Seções do controle de gastos" className="mt-3" />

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
              key={`${tab}:${range.from}:${range.to}`}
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
