/**
 * Controle de Gastos — seção "Metas".
 *
 * As metas aparecem logo de cara. Cada meta pode ter submetas (ex.: "Morar
 * juntos" → sofá, TV, cama, geladeira…), cada uma com valor e progresso
 * próprios. O valor da meta é digitado ou é a soma das submetas.
 *
 * "Guardado no mês" é só o que o dono informa (padrão R$ 0).
 */
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  ExternalLink,
  Link2,
  Loader2,
  Pencil,
  PiggyBank,
  Plus,
  Sparkles,
  Target,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { EmptyGlass, GlassBadge, GlassCard, NeonNumber, ProgressBar, SectionTitle } from "@/components/spend-control/glass";
import { formatBRL, monthLabel } from "@/lib/spend-control/engine";
import { errorMessage, parseMoney } from "@/lib/spend-control/input";
import type { NewGoalItem, SectionProps, SpendControlApi, WishlistCategoryOption } from "@/lib/spend-control/types";
import type { FinancialGoal, GoalDeposit, GoalItem } from "@/types";
import { btnPrimarySm, btnSecondarySm } from "@/lib/ui";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// helpers (não exportados)
// ---------------------------------------------------------------------------
const EPS = 0.005;
const GOAL_EMOJIS = ["🏡", "✈️", "💍", "🚗", "🛟", "🎓", "💻", "🐶", "👶", "🎉"];
const ITEM_EMOJIS = ["🛋️", "📺", "🛏️", "🧊", "🍳", "🫧", "🪑", "💡", "🖼️", "🧺", "🚿", "📦"];

const HOME_TEMPLATE: NewGoalItem[] = [
  { name: "Sofá", emoji: "🛋️", target_amount: 3500 },
  { name: "TV", emoji: "📺", target_amount: 2800 },
  { name: "Cama + colchão", emoji: "🛏️", target_amount: 4200 },
  { name: "Geladeira", emoji: "🧊", target_amount: 4500 },
  { name: "Fogão", emoji: "🍳", target_amount: 1500 },
  { name: "Máquina de lavar", emoji: "🫧", target_amount: 2500 },
  { name: "Mesa e cadeiras", emoji: "🪑", target_amount: 1000 },
];

const round2 = (n: number) => Math.round(n * 100) / 100;

function toInput(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(".", ",");
}

function goalTarget(goal: FinancialGoal, items: GoalItem[]): number {
  if (goal.target_mode === "sum") return round2(items.reduce((s, i) => s + Number(i.target_amount), 0));
  return Number(goal.target_amount) || 0;
}

/**
 * Progresso real da meta: submeta riscada (já comprada) conta como resolvida;
 * o dinheiro guardado cobre o resto. O que foi guardado numa submeta que já
 * foi comprada é considerado gasto nela (não conta duas vezes).
 */
function goalProgress(goal: FinancialGoal, items: GoalItem[]) {
  const target = goalTarget(goal, items);
  const saved = Number(goal.current_amount) || 0;
  const done = items.filter((i) => i.done);
  const bought = round2(done.reduce((s, i) => s + (Number(i.target_amount) || 0), 0));
  const usedFromSaved = done.reduce((s, i) => s + (Number(i.current_amount) || 0), 0);
  const free = round2(Math.max(saved - usedFromSaved, 0));
  const covered = round2(bought + free);
  return { target, saved, bought, free, covered, remaining: round2(Math.max(target - covered, 0)) };
}

/** Só http(s): link e foto vêm da Lista, digitados por alguém. */
function safeUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const u = url.trim();
  return /^https?:\/\//i.test(u) ? u : null;
}

interface ItemGroup {
  key: string;
  label: string | null;
  items: GoalItem[];
}

/** Agrupa as submetas por cômodo (na ordem em que aparecem). */
function groupItems(items: GoalItem[]): ItemGroup[] {
  if (!items.some((i) => i.section)) return [{ key: "all", label: null, items }];
  const map = new Map<string, ItemGroup>();
  for (const i of items) {
    const label = i.section?.trim() || "Outros";
    const g = map.get(label);
    if (g) g.items.push(i);
    else map.set(label, { key: label, label, items: [i] });
  }
  const groups = [...map.values()];
  // "Outros" (submetas digitadas na mão) por último
  return [...groups.filter((g) => g.label !== "Outros"), ...groups.filter((g) => g.label === "Outros")];
}

function pct(current: number, target: number): number {
  return target > 0 ? Math.min(current / target, 1) : 0;
}

function spDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
}

function shortDate(iso: string): string {
  const [, m, d] = spDay(iso).split("-");
  return `${d}/${m}`;
}

function deadlineText(deadline: string | null, today: string): string | null {
  if (!deadline) return null;
  const [y, m, d] = deadline.slice(0, 10).split("-").map(Number);
  const [ty, tm, td] = today.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d || !ty || !tm || !td) return null;
  const months = (y - ty) * 12 + (m - tm) - (d < td ? 1 : 0);
  if (Date.UTC(y, m - 1, d) < Date.UTC(ty, tm - 1, td)) return "prazo passou";
  if (months <= 0) return "este mês";
  return months === 1 ? "falta 1 mês" : `faltam ${months} meses`;
}

const iconBtn =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-40";

// ---------------------------------------------------------------------------
// Campo de dinheiro simples
// ---------------------------------------------------------------------------
function MoneyInput({
  value,
  onChange,
  placeholder = "0,00",
  label,
  className,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  label: string;
  className?: string;
  autoFocus?: boolean;
}) {
  return (
    <div className={cn("relative", className)}>
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">R$</span>
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode="decimal"
        placeholder={placeholder}
        aria-label={label}
        autoFocus={autoFocus}
        className="sc-num h-10 pl-9 text-right"
      />
    </div>
  );
}

function EmojiPicker({ value, options, onChange }: { value: string; options: string[]; onChange: (e: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((e) => (
        <button
          key={e}
          type="button"
          onClick={() => onChange(e)}
          aria-pressed={value === e}
          className={cn(
            "flex size-9 items-center justify-center rounded-xl text-lg transition-colors",
            value === e ? "bg-[var(--sc-neon-soft)] ring-1 ring-[var(--sc-neon-glow)]" : "bg-muted/40 hover:bg-muted/70",
          )}
        >
          {e}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Criar meta
// ---------------------------------------------------------------------------
interface DraftItem {
  key: number;
  name: string;
  emoji: string;
  amount: string;
}

function NewGoalForm({ api, onDone, template }: { api: SpendControlApi; onDone: () => void; template: boolean }) {
  const [name, setName] = useState(template ? "Morar juntos" : "");
  const [emoji, setEmoji] = useState(template ? "🏡" : "🎯");
  const [mode, setMode] = useState<"manual" | "sum">(template ? "sum" : "manual");
  const [total, setTotal] = useState(template ? "20000" : "");
  const [deadline, setDeadline] = useState("");
  const [items, setItems] = useState<DraftItem[]>(() =>
    template
      ? HOME_TEMPLATE.map((i, k) => ({ key: k, name: i.name, emoji: i.emoji ?? "📦", amount: String(i.target_amount) }))
      : [],
  );
  const [busy, setBusy] = useState(false);

  const itemsSum = round2(items.reduce((s, i) => s + (parseMoney(i.amount) ?? 0), 0));
  const totalValue = parseMoney(total) ?? 0;
  const finalTarget = mode === "sum" ? itemsSum : totalValue;

  const addRow = () =>
    setItems((prev) => [...prev, { key: (prev.at(-1)?.key ?? 0) + 1, name: "", emoji: ITEM_EMOJIS[prev.length % ITEM_EMOJIS.length] ?? "📦", amount: "" }]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return toast.error("Dá um nome pra meta.");
    if (finalTarget <= 0) {
      return toast.error(mode === "sum" ? "Coloca o valor de pelo menos uma submeta." : "Coloca o valor total da meta.");
    }
    setBusy(true);
    try {
      await api.addGoal({
        name,
        emoji,
        target_mode: mode,
        target_amount: finalTarget,
        deadline: deadline || null,
        items: items
          .filter((i) => i.name.trim())
          .map((i) => ({ name: i.name, emoji: i.emoji, target_amount: parseMoney(i.amount) ?? 0 })),
      });
      toast.success(`${emoji} ${name.trim()} criada.`);
      onDone();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <GlassCard tone="tint" glow="accent" className="p-4 sm:p-5">
      <form onSubmit={submit} className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-base font-semibold">Nova meta</p>
          <button type="button" onClick={onDone} className={iconBtn} aria-label="Cancelar">
            <X className="size-4" aria-hidden />
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Morar juntos" aria-label="Nome da meta" className="h-11" />
          <Input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} aria-label="Prazo (opcional)" className="h-11 sm:w-44" />
        </div>
        <EmojiPicker value={emoji} options={GOAL_EMOJIS} onChange={setEmoji} />

        <div className="grid grid-cols-2 gap-2 rounded-2xl bg-muted/40 p-1">
          {(["manual", "sum"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={cn(
                "min-h-10 rounded-xl px-3 text-sm font-medium transition-colors",
                mode === m ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {m === "manual" ? "Valor total" : "Soma das submetas"}
            </button>
          ))}
        </div>

        {mode === "manual" && (
          <MoneyInput value={total} onChange={setTotal} label="Valor total da meta" placeholder="20.000" />
        )}

        <div>
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Submetas</p>
            <span className="sc-num text-xs text-muted-foreground">soma {formatBRL(itemsSum)}</span>
          </div>
          <ul className="mt-2 space-y-2">
            {items.map((it, idx) => (
              <li key={it.key} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setItems((prev) =>
                      prev.map((p) =>
                        p.key === it.key
                          ? { ...p, emoji: ITEM_EMOJIS[(ITEM_EMOJIS.indexOf(p.emoji) + 1) % ITEM_EMOJIS.length] ?? "📦" }
                          : p,
                      ),
                    )
                  }
                  className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted/40 text-lg"
                  aria-label="Trocar ícone"
                >
                  {it.emoji}
                </button>
                <Input
                  value={it.name}
                  onChange={(e) => setItems((prev) => prev.map((p) => (p.key === it.key ? { ...p, name: e.target.value } : p)))}
                  placeholder={`Submeta ${idx + 1}`}
                  aria-label="Nome da submeta"
                  className="h-10 min-w-0 flex-1"
                />
                <MoneyInput
                  value={it.amount}
                  onChange={(v) => setItems((prev) => prev.map((p) => (p.key === it.key ? { ...p, amount: v } : p)))}
                  label="Valor da submeta"
                  className="w-28 shrink-0 sm:w-32"
                />
                <button
                  type="button"
                  onClick={() => setItems((prev) => prev.filter((p) => p.key !== it.key))}
                  className={iconBtn}
                  aria-label="Remover submeta"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={addRow} className={cn(btnSecondarySm, "mt-2 min-h-10")}>
            <Plus className="size-3.5" aria-hidden /> Adicionar submeta
          </button>
          {mode === "manual" && items.length > 0 && Math.abs(itemsSum - totalValue) > EPS && totalValue > 0 && (
            <p className="mt-2 text-[11px] text-muted-foreground">
              As submetas somam {formatBRL(itemsSum)}; a meta fica em {formatBRL(totalValue)}. Se preferir, troque pra
              "Soma das submetas".
            </p>
          )}
        </div>

        <button type="submit" disabled={busy} className={cn(btnPrimarySm, "min-h-11 w-full text-sm")}>
          {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
          Criar meta de {formatBRL(finalTarget)}
        </button>
      </form>
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Guardar (depósito) numa meta ou submeta
// ---------------------------------------------------------------------------
function DepositForm({
  goal,
  items,
  api,
  month,
  presetItemId,
  onClose,
}: {
  goal: FinancialGoal;
  items: GoalItem[];
  api: SpendControlApi;
  month: string;
  presetItemId: string | null;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [itemId, setItemId] = useState<string | null>(presetItemId);
  const [busy, setBusy] = useState(false);
  const target = items.find((i) => i.id === itemId) ?? null;
  const remaining = target
    ? Math.max(Number(target.target_amount) - Number(target.current_amount), 0)
    : Math.max(goalTarget(goal, items) - Number(goal.current_amount), 0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const value = parseMoney(amount);
    if (value === null || value <= 0) return toast.error("Valor inválido. Usa algo como 150 ou 89,90.");
    setBusy(true);
    try {
      await api.addDeposit(goal.id, value, `Guardado em ${monthLabel(month)}`, month, itemId);
      toast.success(`${formatBRL(value)} guardados em ${target ? `${target.emoji ?? ""} ${target.name}` : goal.name}.`);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 rounded-2xl border border-[var(--sc-neon-soft)] bg-background/40 p-3">
      {items.length > 0 && (
        <div className="sc-scroll-x -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-2">
          <button
            type="button"
            onClick={() => setItemId(null)}
            className={cn(
              "min-h-9 shrink-0 rounded-full px-3 text-xs font-medium",
              itemId === null ? "bg-[var(--sc-neon-soft)] text-[var(--sc-neon-ink)]" : "bg-muted/40 text-muted-foreground",
            )}
          >
            Meta geral
          </button>
          {items
            .filter((i) => !i.done)
            .map((i) => (
              <button
                key={i.id}
                type="button"
                onClick={() => setItemId(i.id)}
                className={cn(
                  "min-h-9 shrink-0 rounded-full px-3 text-xs font-medium",
                  itemId === i.id ? "bg-[var(--sc-neon-soft)] text-[var(--sc-neon-ink)]" : "bg-muted/40 text-muted-foreground",
                )}
              >
                {i.emoji} {i.name}
              </button>
            ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <MoneyInput value={amount} onChange={setAmount} label="Quanto guardar" className="min-w-0 flex-1" autoFocus />
        <button type="submit" disabled={busy} className={cn(btnPrimarySm, "min-h-10")}>
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <PiggyBank className="size-3.5" aria-hidden />}
          Guardar
        </button>
        <button type="button" onClick={onClose} className={iconBtn} aria-label="Fechar">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {remaining > EPS && (
        <button
          type="button"
          onClick={() => setAmount(toInput(round2(remaining)))}
          className="mt-2 text-[11px] font-medium text-[var(--sc-neon-ink)] underline-offset-2 hover:underline"
        >
          Completar ({formatBRL(remaining)})
        </button>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Submeta
// ---------------------------------------------------------------------------
/** Foto (ou emoji) da submeta. Com link, tocar na foto abre o produto. */
function ItemThumb({ item }: { item: GoalItem }) {
  const src = safeUrl(item.image_url);
  const link = safeUrl(item.link);
  const [broken, setBroken] = useState(false);
  const face =
    src && !broken ? (
      <img
        src={src}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className={cn("size-10 rounded-lg bg-white object-contain", item.done && "opacity-60")}
      />
    ) : (
      <span className="flex size-10 items-center justify-center rounded-lg bg-muted/40 text-lg leading-none" aria-hidden>
        {item.emoji ?? "📦"}
      </span>
    );
  if (!link) return <span className="shrink-0">{face}</span>;
  return (
    <a
      href={link}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Abrir o link de ${item.name}`}
      title="Abrir o produto"
      className="relative shrink-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-[var(--sc-neon)]"
    >
      {face}
      <span className="absolute -bottom-1 -right-1 flex size-4 items-center justify-center rounded-full bg-card text-muted-foreground shadow-sm ring-1 ring-border/60">
        <ExternalLink className="size-2.5" aria-hidden />
      </span>
    </a>
  );
}

function ItemRow({
  item,
  api,
  onSave,
}: {
  item: GoalItem;
  api: SpendControlApi;
  onSave: (itemId: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(item.name);
  const [amount, setAmount] = useState(toInput(Number(item.target_amount)));
  const target = Number(item.target_amount) || 0;
  const current = Number(item.current_amount) || 0;
  const complete = item.done || (target > 0 && current >= target - EPS);
  const fromList = Boolean(item.wishlist_item_id);

  async function run(task: () => Promise<void>, ok?: string) {
    try {
      await task();
      if (ok) toast.success(ok);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  if (editing) {
    return (
      <li className="flex items-center gap-2 rounded-xl bg-muted/30 p-2">
        <span className="text-lg" aria-hidden>
          {item.emoji ?? "📦"}
        </span>
        <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="Nome da submeta" className="h-10 min-w-0 flex-1" />
        <MoneyInput value={amount} onChange={setAmount} label="Valor da submeta" className="w-28 shrink-0" />
        <button
          type="button"
          className={cn(iconBtn, "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground")}
          aria-label="Salvar submeta"
          onClick={() =>
            void run(async () => {
              const value = parseMoney(amount);
              if (!name.trim()) throw new Error("Dá um nome pra submeta.");
              if (value === null) throw new Error("Valor inválido.");
              await api.updateGoalItem(item.id, { name: name.trim(), target_amount: value });
              setEditing(false);
            }, fromList ? "Salvo aqui e na Lista" : undefined)
          }
        >
          <Check className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          className={iconBtn}
          aria-label="Apagar submeta"
          onClick={() => {
            const msg = fromList
              ? `Tirar "${item.name}" da meta? Ele continua na Lista — se mexer nele lá, ele volta pra cá. Pra sumir de vez, apague ou marque "desistido" na Lista.`
              : `Apagar a submeta "${item.name}"? O que já foi guardado nela continua na meta.`;
            if (window.confirm(msg)) {
              void run(() => api.deleteGoalItem(item.id), "Submeta apagada");
            }
          }}
        >
          <Trash2 className="size-4" aria-hidden />
        </button>
      </li>
    );
  }

  const subtitle = item.done
    ? target > 0
      ? `comprado · ${formatBRL(target)}`
      : "já comprado"
    : target > 0
      ? current > 0
        ? `${formatBRL(current)} de ${formatBRL(target)}`
        : formatBRL(target)
      : "sem preço ainda";

  return (
    <li className={cn("rounded-xl p-1.5 transition-colors sm:p-2", complete ? "bg-[color-mix(in_oklab,var(--sc-ok)_12%,transparent)]" : "hover:bg-muted/30")}>
      <div className="flex items-center gap-2 sm:gap-2.5">
        <button
          type="button"
          onClick={() =>
            void run(
              () => api.updateGoalItem(item.id, { done: !item.done }),
              item.done ? undefined : `${item.emoji ?? ""} ${item.name} riscado${fromList ? " (aqui e na Lista)" : " da lista"}!`
            )
          }
          aria-pressed={item.done}
          aria-label={item.done ? `Desmarcar ${item.name}` : `Marcar ${item.name} como comprado`}
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-full border transition-colors",
            item.done ? "border-[var(--sc-ok)] bg-[var(--sc-ok)] text-white" : "border-muted-foreground/40 hover:border-[var(--sc-ok)]",
          )}
        >
          {item.done && <Check className="size-4" aria-hidden />}
        </button>
        <ItemThumb item={item} />
        <span className="min-w-0 flex-1">
          <span className={cn("line-clamp-2 block break-words text-sm font-medium leading-snug", item.done && "text-muted-foreground line-through")}>{item.name}</span>
          <span className="sc-num line-clamp-2 block text-[11px] leading-snug text-muted-foreground">{subtitle}</span>
        </span>
        {!item.done && (
          <button type="button" onClick={() => onSave(item.id)} className={cn(btnSecondarySm, "min-h-9 px-2 sm:px-2.5")} aria-label={`Guardar em ${item.name}`}>
            <PiggyBank className="size-3.5" aria-hidden />
          </button>
        )}
        <button type="button" onClick={() => setEditing(true)} className={cn(iconBtn, "size-8 sm:size-9")} aria-label={`Editar ${item.name}`}>
          <Pencil className="size-3.5" aria-hidden />
        </button>
      </div>
      {target > 0 && !item.done && current > 0 && (
        <div className="mt-1.5 pl-[5.25rem] pr-1 sm:pl-[5.75rem]">
          <ProgressBar
            value={current}
            max={target}
            tone={complete ? "ok" : "accent"}
            overTone={null}
            size="sm"
            label={`Progresso de ${item.name}`}
            valueText={`${formatBRL(current)} de ${formatBRL(target)}`}
          />
        </div>
      )}
    </li>
  );
}

/** Um cômodo (ou grupo) de submetas, recolhível. */
function ItemGroupBlock({
  group,
  api,
  defaultOpen,
  onSave,
}: {
  group: ItemGroup;
  api: SpendControlApi;
  defaultOpen: boolean;
  onSave: (itemId: string) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const list = (
    <ul className="space-y-1">
      {group.items.map((item) => (
        <ItemRow key={item.id} item={item} api={api} onSave={onSave} />
      ))}
    </ul>
  );
  if (!group.label) return list;

  const done = group.items.filter((i) => i.done).length;
  const left = round2(group.items.filter((i) => !i.done).reduce((s, i) => s + (Number(i.target_amount) || 0), 0));
  const all = done === group.items.length;
  return (
    <section className="rounded-2xl border border-border/40">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center gap-2 rounded-2xl px-3 py-2 text-left hover:bg-muted/30"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{group.label}</span>
          <span className={cn("sc-num block truncate text-[11px]", all ? "text-[var(--sc-ok)]" : "text-muted-foreground")}>
            {all
              ? `${group.items.length}/${group.items.length} · tudo comprado`
              : `${done}/${group.items.length} comprado${done === 1 ? "" : "s"}${left > 0 ? ` · faltam ${formatBRL(left)}` : ""}`}
          </span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && <div className="px-1 pb-1">{list}</div>}
    </section>
  );
}

function AddItemInline({ goalId, api }: { goalId: string; api: SpendControlApi }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("📦");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={cn(btnSecondarySm, "min-h-10")}>
        <Plus className="size-3.5" aria-hidden /> Submeta
      </button>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const value = parseMoney(amount);
    if (!name.trim()) return toast.error("Dá um nome pra submeta.");
    if (value === null) return toast.error("Valor inválido.");
    setBusy(true);
    try {
      await api.addGoalItem(goalId, { name, emoji, target_amount: value });
      setName("");
      setAmount("");
      setOpen(false);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-2 space-y-2 rounded-2xl bg-muted/30 p-3">
      <EmojiPicker value={emoji} options={ITEM_EMOJIS} onChange={setEmoji} />
      <div className="flex items-center gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Sofá" aria-label="Nome da submeta" className="h-10 min-w-0 flex-1" autoFocus />
        <MoneyInput value={amount} onChange={setAmount} label="Valor da submeta" className="w-28 shrink-0" />
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className={cn(btnSecondarySm, "min-h-10")}>
          Cancelar
        </button>
        <button type="submit" disabled={busy} className={cn(btnPrimarySm, "min-h-10")}>
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
          Adicionar
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Meta
// ---------------------------------------------------------------------------
function GoalEditor({
  goal,
  items,
  api,
  onClose,
}: {
  goal: FinancialGoal;
  items: GoalItem[];
  api: SpendControlApi;
  onClose: () => void;
}) {
  const [name, setName] = useState(goal.name);
  const [emoji, setEmoji] = useState(goal.emoji ?? "🎯");
  const [mode, setMode] = useState<"manual" | "sum">(goal.target_mode === "sum" ? "sum" : "manual");
  const [total, setTotal] = useState(toInput(Number(goal.target_amount)));
  const [deadline, setDeadline] = useState(goal.deadline?.slice(0, 10) ?? "");
  const [busy, setBusy] = useState(false);
  const [cats, setCats] = useState<WishlistCategoryOption[] | null>(null);
  const [follow, setFollow] = useState<string[]>(goal.wishlist_categories ?? []);
  const listCats = api.listWishlistCategories;

  useEffect(() => {
    if (cats !== null) return;
    let alive = true;
    listCats()
      .then((c) => {
        if (alive) setCats(c);
      })
      .catch(() => {
        if (alive) setCats([]);
      });
    return () => {
      alive = false;
    };
  }, [cats, listCats]);

  async function save() {
    if (!name.trim()) return toast.error("Dá um nome pra meta.");
    const value = parseMoney(total);
    if (mode === "manual" && (value === null || value <= 0)) return toast.error("Coloca o valor total da meta.");
    const was = goal.wishlist_categories ?? [];
    const linkChanged = [...was].sort().join(",") !== [...follow].sort().join(",");
    const removed = was.filter((c) => !follow.includes(c));
    if (removed.length > 0) {
      const names = removed.map((v) => cats?.find((c) => c.value === v)?.label ?? v).join(", ");
      if (!window.confirm(`Parar de puxar ${names} da Lista? As submetas desses itens saem da meta (as que já têm dinheiro guardado ficam). A Lista não muda.`)) return;
    }
    setBusy(true);
    try {
      await api.updateGoal(goal.id, {
        name: name.trim(),
        emoji,
        target_mode: mode,
        deadline: deadline || null,
        ...(mode === "manual" && value !== null ? { target_amount: value } : {}),
      });
      if (linkChanged) {
        const added = await api.linkGoalToWishlist(goal.id, follow);
        toast.success(added > 0 ? `${added} ${added === 1 ? "item da Lista virou submeta" : "itens da Lista viraram submetas"}` : "Ligação com a Lista atualizada");
      }
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Apagar a meta "${goal.name}" com as submetas e o histórico de depósitos? Não dá pra desfazer.`)) return;
    setBusy(true);
    try {
      await api.deleteGoal(goal.id);
      toast.success("Meta apagada");
    } catch (err) {
      toast.error(errorMessage(err));
      setBusy(false);
    }
  }

  const sum = round2(items.reduce((s, i) => s + Number(i.target_amount), 0));
  return (
    <div className="mt-3 space-y-3 rounded-2xl bg-muted/30 p-3">
      <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="Nome da meta" className="h-10" />
      <EmojiPicker value={emoji} options={GOAL_EMOJIS} onChange={setEmoji} />
      <div className="grid grid-cols-2 gap-2 rounded-2xl bg-muted/40 p-1">
        {(["manual", "sum"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={cn(
              "min-h-10 rounded-xl px-3 text-sm font-medium transition-colors",
              mode === m ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
            )}
          >
            {m === "manual" ? "Valor total" : `Soma (${formatBRL(sum)})`}
          </button>
        ))}
      </div>
      {mode === "manual" && <MoneyInput value={total} onChange={setTotal} label="Valor total da meta" />}
      <label className="block">
        <span className="mb-1 block text-[11px] text-muted-foreground">Prazo (opcional)</span>
        <Input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className="h-10" />
      </label>
      <div>
        <span className="mb-1.5 flex items-center gap-1 text-[11px] text-muted-foreground">
          <Link2 className="size-3" aria-hidden /> Puxar itens da Lista
        </span>
        {cats === null ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Carregando categorias da Lista" />
        ) : cats.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">A Lista ainda não tem categorias.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {cats.map((c) => {
              const on = follow.includes(c.value);
              return (
                <button
                  key={c.value}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setFollow((f) => (on ? f.filter((v) => v !== c.value) : [...f, c.value]))}
                  className={cn(
                    "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
                    on
                      ? "border-[var(--sc-neon)] bg-[var(--sc-neon-soft)] text-foreground"
                      : "border-border/60 text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span aria-hidden>{c.emoji}</span>
                  {c.label}
                  <span className="sc-num opacity-70">{c.count}</span>
                </button>
              );
            })}
          </div>
        )}
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          Os itens dessas categorias viram submetas com link e foto, e item novo na Lista entra sozinho. Riscou aqui, fica
          comprado na Lista — e vice-versa.
        </p>
      </div>
      <div className="flex flex-wrap justify-between gap-2">
        <button type="button" onClick={() => void remove()} disabled={busy} className={cn(btnSecondarySm, "min-h-10 text-[var(--sc-bad)]")}>
          <Trash2 className="size-3.5" aria-hidden /> Apagar meta
        </button>
        <span className="flex gap-2">
          <button type="button" onClick={onClose} className={cn(btnSecondarySm, "min-h-10")}>
            Cancelar
          </button>
          <button type="button" onClick={() => void save()} disabled={busy} className={cn(btnPrimarySm, "min-h-10")}>
            <Check className="size-3.5" aria-hidden /> Salvar
          </button>
        </span>
      </div>
    </div>
  );
}

function GoalCard({
  goal,
  items,
  deposits,
  api,
  month,
  today,
}: {
  goal: FinancialGoal;
  items: GoalItem[];
  deposits: GoalDeposit[];
  api: SpendControlApi;
  month: string;
  today: string;
}) {
  const [depositFor, setDepositFor] = useState<{ itemId: string | null } | null>(null);
  const [editing, setEditing] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const prog = goalProgress(goal, items);
  const { target, remaining } = prog;
  const current = prog.covered;
  const progress = pct(current, target);
  const complete = target > 0 && current >= target - EPS;
  const doneCount = items.filter((i) => i.done).length;
  const groups = useMemo(() => groupItems(items), [items]);
  const linked = (goal.wishlist_categories?.length ?? 0) > 0;
  const dl = deadlineText(goal.deadline, today);
  const itemName = new Map(items.map((i) => [i.id, `${i.emoji ?? ""} ${i.name}`]));

  return (
    <GlassCard glow={complete ? "ok" : undefined} className="p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--sc-neon-soft)] text-2xl" aria-hidden>
          {goal.emoji ?? "🎯"}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold">{goal.name}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
            {goal.target_mode === "sum" ? <span>soma das submetas</span> : <span>valor total</span>}
            {items.length > 0 && (
              <span>
                · {doneCount}/{items.length} riscadas
              </span>
            )}
            {dl && <GlassBadge tone={dl === "prazo passou" ? "bad" : "neutral"}>{dl}</GlassBadge>}
            {linked && <GlassBadge icon={<Link2 />}>ligada à Lista</GlassBadge>}
          </p>
        </div>
        <button type="button" onClick={() => setEditing((v) => !v)} className={iconBtn} aria-label={`Editar ${goal.name}`}>
          <Pencil className="size-4" aria-hidden />
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <NeonNumber value={current} className="sc-num block text-[clamp(1.6rem,7vw,2.25rem)] font-semibold leading-none" />
          <p className="sc-num mt-1 text-xs text-muted-foreground">de {formatBRL(target)}</p>
          {prog.bought > 0 && (
            <p className="sc-num mt-0.5 text-[11px] text-muted-foreground">
              {formatBRL(prog.bought)} já comprado · {formatBRL(prog.free)} guardado
            </p>
          )}
        </div>
        <p className="sc-num text-right text-sm font-semibold">
          {complete ? (
            <span className="text-[var(--sc-ok)]">Meta batida! 🎉</span>
          ) : (
            <>
              {Math.round(progress * 100)}% <span className="font-normal text-muted-foreground">· faltam {formatBRL(remaining)}</span>
            </>
          )}
        </p>
      </div>
      <ProgressBar
        className="mt-2"
        value={current}
        max={target}
        tone={complete ? "ok" : "accent"}
        overTone={null}
        label={`Progresso de ${goal.name}`}
        valueText={`${formatBRL(current)} de ${formatBRL(target)}`}
      />

      {editing && <GoalEditor goal={goal} items={items} api={api} onClose={() => setEditing(false)} />}

      {items.length > 0 && (
        <div className="mt-4 space-y-2">
          {groups.map((group) => (
            <ItemGroupBlock
              key={group.key}
              group={group}
              api={api}
              defaultOpen={groups.length === 1 || items.length <= 10}
              onSave={(itemId) => setDepositFor({ itemId })}
            />
          ))}
        </div>
      )}

      {depositFor && (
        <DepositForm
          key={depositFor.itemId ?? "geral"}
          goal={goal}
          items={items}
          api={api}
          month={month}
          presetItemId={depositFor.itemId}
          onClose={() => setDepositFor(null)}
        />
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!depositFor && (
          <button type="button" onClick={() => setDepositFor({ itemId: null })} className={cn(btnPrimarySm, "min-h-10")}>
            <PiggyBank className="size-3.5" aria-hidden /> Guardar
          </button>
        )}
        <AddItemInline goalId={goal.id} api={api} />
        {deposits.length > 0 && (
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            aria-expanded={historyOpen}
            className="ml-auto inline-flex min-h-10 items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            Histórico ({deposits.length})
            <ChevronDown className={cn("size-3.5 transition-transform", historyOpen && "rotate-180")} aria-hidden />
          </button>
        )}
      </div>

      {historyOpen && deposits.length > 0 && (
        <ul className="mt-2 space-y-1">
          {deposits.map((d) => (
            <li key={d.id} className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm hover:bg-muted/30">
              <span className="sc-num w-12 shrink-0 text-xs text-muted-foreground">{shortDate(d.created_at)}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                {d.item_id ? (itemName.get(d.item_id) ?? "submeta") : "meta geral"}
              </span>
              <span className="sc-num font-semibold">{formatBRL(Number(d.amount))}</span>
              <button
                type="button"
                className={iconBtn}
                aria-label="Desfazer depósito"
                onClick={async () => {
                  try {
                    await api.deleteDeposit(d.id);
                    toast.success("Depósito desfeito");
                  } catch (err) {
                    toast.error(errorMessage(err));
                  }
                }}
              >
                <Undo2 className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Guardado no mês (manual, padrão 0)
// ---------------------------------------------------------------------------
function SavedCard({ summary, api, month }: Pick<SectionProps, "summary" | "api" | "month">) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const label = monthLabel(month);

  async function save(value: number | null) {
    setBusy(true);
    try {
      await api.upsertMonth(month, { saved_override: value });
      toast.success(value ? `Guardado em ${label}: ${formatBRL(value)}.` : `Guardado de ${label} zerado.`);
      setEditing(false);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <GlassCard className="p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Guardado em {label}</p>
          <p className="sc-num mt-1 text-2xl font-semibold">{formatBRL(summary.saved)}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {summary.allocated > EPS ? `${formatBRL(summary.allocated)} já foram pras metas neste período.` : "Informe quanto você guardou, se quiser acompanhar."}
          </p>
        </div>
        {!editing && (
          <span className="flex gap-2">
            {summary.saved > EPS && (
              <button type="button" onClick={() => void save(null)} disabled={busy} className={cn(btnSecondarySm, "min-h-10")}>
                Zerar
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setDraft(toInput(summary.saved));
                setEditing(true);
              }}
              className={cn(btnSecondarySm, "min-h-10")}
            >
              <Pencil className="size-3.5" aria-hidden /> {summary.saved > EPS ? "Editar" : "Informar"}
            </button>
          </span>
        )}
      </div>
      {editing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const value = draft.trim() === "" ? 0 : parseMoney(draft);
            if (value === null || value < 0) return toast.error("Valor inválido.");
            void save(value > 0 ? value : null);
          }}
          className="mt-3 flex items-center gap-2"
        >
          <MoneyInput value={draft} onChange={setDraft} label={`Quanto guardei em ${label}`} className="min-w-0 flex-1" autoFocus />
          <button type="submit" disabled={busy} className={cn(btnPrimarySm, "min-h-10")}>
            <Check className="size-3.5" aria-hidden /> Salvar
          </button>
          <button type="button" onClick={() => setEditing(false)} className={iconBtn} aria-label="Cancelar">
            <X className="size-4" aria-hidden />
          </button>
        </form>
      )}
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Seção
// ---------------------------------------------------------------------------
export function GoalsSection({ summary, api, month }: SectionProps) {
  const [creating, setCreating] = useState<null | "blank" | "home">(null);
  const today = api.input.today;

  const goals = useMemo(
    () =>
      [...api.goals].sort((a, b) => {
        const ia = api.itemsByGoal[a.id] ?? [];
        const ib = api.itemsByGoal[b.id] ?? [];
        const pa = goalProgress(a, ia);
        const pb = goalProgress(b, ib);
        const ca = pa.target > 0 && pa.remaining <= EPS ? 1 : 0;
        const cb = pb.target > 0 && pb.remaining <= EPS ? 1 : 0;
        return ca - cb || a.created_at.localeCompare(b.created_at);
      }),
    [api.goals, api.itemsByGoal],
  );

  const totals = useMemo(() => {
    let target = 0;
    let current = 0;
    let bought = 0;
    for (const g of api.goals) {
      const p = goalProgress(g, api.itemsByGoal[g.id] ?? []);
      target += p.target;
      current += p.saved;
      bought += p.bought;
    }
    return { target: round2(target), current: round2(current), bought: round2(bought) };
  }, [api.goals, api.itemsByGoal]);

  let header: ReactNode = null;
  if (goals.length > 0) {
    header = (
      <p className="text-sm text-muted-foreground">
        <span className="sc-num font-semibold text-foreground">{formatBRL(totals.current)}</span> guardados de{" "}
        <span className="sc-num">{formatBRL(totals.target)}</span> em {goals.length} meta{goals.length === 1 ? "" : "s"}
        {totals.bought > 0 && (
          <>
            {" "}· <span className="sc-num">{formatBRL(totals.bought)}</span> já comprado
          </>
        )}
        .
      </p>
    );
  }

  return (
    <section className="space-y-4">
      <SectionTitle
        eyebrow="Metas"
        title="Pra onde o dinheiro"
        accent="vai"
        description="Crie a meta, quebre em submetas e vá riscando conforme guarda."
        action={
          !creating && (
            <button type="button" onClick={() => setCreating("blank")} className={cn(btnPrimarySm, "min-h-10")}>
              <Plus className="size-3.5" aria-hidden /> Nova meta
            </button>
          )
        }
      />
      {header}

      {creating && (
        <NewGoalForm key={creating} api={api} template={creating === "home"} onDone={() => setCreating(null)} />
      )}

      {goals.length === 0 && !creating && (
        <EmptyGlass
          icon={<Target />}
          title="Nenhuma meta ainda"
          description="Comece por algo que vocês querem muito. Dá pra quebrar em submetas (sofá, TV, cama…) e ver cada uma enchendo."
          action={
            <span className="flex flex-wrap justify-center gap-2">
              <button type="button" onClick={() => setCreating("home")} className={cn(btnPrimarySm, "min-h-10")}>
                <Sparkles className="size-3.5" aria-hidden /> Começar com "Morar juntos"
              </button>
              <button type="button" onClick={() => setCreating("blank")} className={cn(btnSecondarySm, "min-h-10")}>
                <Plus className="size-3.5" aria-hidden /> Meta em branco
              </button>
            </span>
          }
        />
      )}

      {goals.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          {goals.map((goal) => (
            <GoalCard
              key={goal.id}
              goal={goal}
              items={api.itemsByGoal[goal.id] ?? []}
              deposits={api.depositsByGoal[goal.id] ?? []}
              api={api}
              month={month}
              today={today}
            />
          ))}
        </div>
      )}

      <SavedCard summary={summary} api={api} month={month} />
    </section>
  );
}
