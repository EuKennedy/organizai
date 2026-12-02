import { errorMessage, parseMoney } from "@/lib/spend-control/input";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { monthLabel } from "@/lib/spend-control/engine";
import type { MonthSummary, SpendControlApi } from "@/lib/spend-control/types";
import { btnPrimary, btnSecondary, btnSecondarySm, chip, chipActive, chipIdle } from "@/lib/ui";
import { cn } from "@/lib/utils";
import { EXPENSE_CATEGORIES } from "@/types";

interface SpendSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  api: SpendControlApi;
  /** yyyy-mm */
  month: string;
  summary: MonthSummary;
}

const WEEKDAYS = [
  { value: 1, short: "seg", long: "segunda" },
  { value: 2, short: "ter", long: "terça" },
  { value: 3, short: "qua", long: "quarta" },
  { value: 4, short: "qui", long: "quinta" },
  { value: 5, short: "sex", long: "sexta" },
  { value: 6, short: "sáb", long: "sábado" },
  { value: 0, short: "dom", long: "domingo" },
] as const;

const CATEGORY_LABELS: Record<string, string> = {
  Alimentacao: "Alimentação",
  Saude: "Saúde",
  Educacao: "Educação",
  Servicos: "Serviços",
  Transferencias: "Transferências",
  Salario: "Salário",
};

function moneyToInput(n: number): string {
  if (!Number.isFinite(n)) return "";
  return String(Math.round(n * 100) / 100).replace(".", ",");
}

function MoneyField({
  label,
  hint,
  value,
  onChange,
  error,
  placeholder,
}: {
  label: string;
  hint?: ReactNode;
  value: string;
  onChange: (v: string) => void;
  error?: string | null;
  placeholder?: string;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <div className="relative">
        <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm text-muted-foreground">
          R$
        </span>
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          placeholder={placeholder ?? "0,00"}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={hint || error ? hintId : undefined}
          className="sc-num h-11 pl-10 text-base"
        />
      </div>
      {error ? (
        <p id={hintId} className="text-xs text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function Block({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="sc-glass-lite space-y-3 rounded-2xl p-3.5">
      <div>
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {description ? <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

type FieldErrors = Partial<Record<"limit" | "relationship" | "leisure" | "saved", string>>;

function SettingsForm({
  api,
  month,
  summary,
  onClose,
}: Omit<SpendSettingsDialogProps, "open" | "onOpenChange"> & { onClose: () => void }) {
  const settings = api.input.settings;
  const [limit, setLimit] = useState(() => moneyToInput(settings.weekday_daily_limit));
  const [weekdays, setWeekdays] = useState<number[]>(() => [...settings.limit_weekdays]);
  const [deliveryDays, setDeliveryDays] = useState<number[]>(() => [...(settings.delivery_allowed_weekdays ?? [])]);
  const [relationship, setRelationship] = useState(() => moneyToInput(settings.relationship_monthly_budget));
  const [leisure, setLeisure] = useState(() => moneyToInput(settings.leisure_monthly_budget));
  const [excluded, setExcluded] = useState<string[]>(() => [...settings.daily_limit_excluded_categories]);
  const [saved, setSaved] = useState(() => (summary.savedIsManual ? moneyToInput(summary.saved) : ""));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);

  const monthName = monthLabel(month);
  const monthRow = api.input.months.find((m) => m.month.slice(0, 7) === month);
  const hasRelationshipOverride = monthRow?.relationship_budget != null;
  const hasLeisureOverride = monthRow?.leisure_budget != null;

  const toggleWeekday = (value: number) =>
    setWeekdays((cur) => (cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value]));
  const toggleDeliveryDay = (value: number) =>
    setDeliveryDays((cur) => (cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value]));
  const toggleCategory = (value: string) =>
    setExcluded((cur) => (cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value]));

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving) return;

    const limitValue = parseMoney(limit);
    const relationshipValue = parseMoney(relationship);
    const leisureValue = leisure.trim() === "" ? 0 : parseMoney(leisure);
    const savedValue = saved.trim() === "" ? null : parseMoney(saved);

    const nextErrors: FieldErrors = {};
    if (limitValue === null) nextErrors.limit = "Coloca um valor, tipo 10 ou 12,50.";
    if (relationshipValue === null) nextErrors.relationship = "Coloca um valor, tipo 1500.";
    if (leisureValue === null) nextErrors.leisure = "Valor inválido. Deixa vazio se não quiser teto.";
    if (saved.trim() !== "" && savedValue === null) nextErrors.saved = "Valor inválido. Deixa vazio pra ficar em R$ 0.";
    setErrors(nextErrors);
    if (limitValue === null || relationshipValue === null || leisureValue === null || nextErrors.saved) {
      toast.error("Confere os valores marcados antes de salvar.");
      return;
    }

    const previousSaved = summary.savedIsManual ? summary.saved : null;
    const savedChanged = savedValue !== previousSaved;

    setSaving(true);
    try {
      await api.updateSettings({
        weekday_daily_limit: limitValue,
        limit_weekdays: [...weekdays].sort((a, b) => a - b),
        relationship_monthly_budget: relationshipValue,
        leisure_monthly_budget: leisureValue,
        daily_limit_excluded_categories: excluded,
        delivery_allowed_weekdays: deliveryDays.length > 0 ? [...deliveryDays].sort((a, b) => a - b) : null,
      });
      if (savedChanged) await api.upsertMonth(month, { saved_override: savedValue });
      toast.success("Limites salvos");
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3" noValidate>
      <Block
        title="Limite do dia"
        description="Quanto você pode gastar com você mesmo nos dias marcados. Passou disso, o dia vira alerta e pede justificativa."
      >
        <MoneyField label="Teto por dia" value={limit} onChange={setLimit} error={errors.limit} />
        <div>
          <p className="mb-1.5 text-xs text-muted-foreground">Dias em que o limite vale</p>
          <div className="grid grid-cols-7 gap-1" role="group" aria-label="Dias em que o limite vale">
            {WEEKDAYS.map((d) => {
              const active = weekdays.includes(d.value);
              return (
                <button
                  key={d.value}
                  type="button"
                  aria-pressed={active}
                  aria-label={d.long}
                  onClick={() => toggleWeekday(d.value)}
                  className={cn(
                    "min-h-11 rounded-xl border border-transparent text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                    active ? chipActive : chipIdle,
                  )}
                >
                  {d.short}
                </button>
              );
            })}
          </div>
          {weekdays.length === 0 ? (
            <p className="mt-1.5 text-xs text-muted-foreground">Sem nenhum dia marcado, o limite diário fica desligado.</p>
          ) : null}
        </div>
      </Block>

      <Block
        title="Delivery"
        description="Dias em que pedir delivery está liberado. Pedido fora deles aparece como furo da regra, com quanto saiu."
      >
        <div className="grid grid-cols-7 gap-1" role="group" aria-label="Dias com delivery liberado">
          {WEEKDAYS.map((d) => {
            const active = deliveryDays.includes(d.value);
            return (
              <button
                key={d.value}
                type="button"
                aria-pressed={active}
                aria-label={`Delivery liberado: ${d.long}`}
                onClick={() => toggleDeliveryDay(d.value)}
                className={cn(
                  "min-h-11 rounded-xl border border-transparent text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                  active ? chipActive : chipIdle,
                )}
              >
                {d.short}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {deliveryDays.length === 0 ? "Sem nenhum dia marcado, a regra fica desligada." : "Padrão: só sábado e domingo."}
        </p>
      </Block>

      <Block title="Tetos do mês" description="Valem pra todos os meses, a não ser que um mês tenha um teto próprio.">
        <MoneyField
          label="Relacionamento (dates e gastos a dois)"
          value={relationship}
          onChange={setRelationship}
          error={errors.relationship}
          hint={hasRelationshipOverride ? `${monthName} tem um teto próprio, que continua valendo.` : undefined}
        />
        <MoneyField
          label="Lazer"
          value={leisure}
          onChange={setLeisure}
          error={errors.leisure}
          hint={
            hasLeisureOverride ? `${monthName} tem um teto próprio, que continua valendo.` : "Deixa vazio ou 0 se não quiser teto."
          }
        />
      </Block>

      <Block
        title="Fora do limite diário"
        description="Categorias marcadas não contam no teto do dia (contas fixas, por exemplo). Elas continuam no total do mês."
      >
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Categorias fora do limite diário">
          {EXPENSE_CATEGORIES.map((cat) => {
            const active = excluded.includes(cat);
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                onClick={() => toggleCategory(cat)}
                className={cn(chip, "min-h-10 px-3.5", active ? chipActive : chipIdle)}
              >
                {CATEGORY_LABELS[cat] ?? cat}
              </button>
            );
          })}
        </div>
      </Block>

      <Block
        title={`Guardei em ${monthName}`}
        description="Só o que você informar. Vazio = R$ 0."
      >
        <MoneyField
          label="Valor guardado no mês"
          value={saved}
          onChange={setSaved}
          error={errors.saved}
          placeholder="0,00"
        />
        {saved.trim() !== "" ? (
          <button type="button" onClick={() => setSaved("")} className={cn(btnSecondarySm, "min-h-10")}>
            <RotateCcw className="size-3.5" aria-hidden />
            Zerar
          </button>
        ) : null}
      </Block>

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <button type="button" onClick={onClose} disabled={saving} className={cn(btnSecondary, "min-h-11")}>
          Cancelar
        </button>
        <button type="submit" disabled={saving} className={cn(btnPrimary, "min-h-11")}>
          {saving ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
          {saving ? "Salvando" : "Salvar limites"}
        </button>
      </div>
    </form>
  );
}

export function SpendSettingsDialog({ open, onOpenChange, api, month, summary }: SpendSettingsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sc-root max-h-[90dvh] overflow-y-auto p-4 sm:max-w-lg sm:p-6">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle className="text-xl">
            Ajustes do <span className="font-serif italic sc-neon-text">controle</span>
          </DialogTitle>
          <DialogDescription>Seus limites, tetos e o que entra em cada conta.</DialogDescription>
        </DialogHeader>
        {/* O form só monta com o dialog aberto, então sempre começa dos valores atuais. */}
        {open ? <SettingsForm api={api} month={month} summary={summary} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}
