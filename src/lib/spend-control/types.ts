/**
 * Controle de Gastos — contrato de tipos.
 *
 * Este arquivo é a fonte da verdade compartilhada entre:
 *   - src/lib/spend-control/engine.ts      (cálculo puro, sem React/Supabase)
 *   - src/hooks/use-spend-control.ts       (dados + mutations no Supabase)
 *   - src/components/spend-control/*       (UI)
 *
 * Regras de negócio (resumo):
 *   - "Conta nos totais" = transação não `ignored` e de conta não `hidden`.
 *   - Gasto PESSOAL do dia = despesas que contam − marcadas como relacionamento
 *     − categorias fixas (settings.daily_limit_excluded_categories).
 *   - Dia de limite = weekday em settings.limit_weekdays (default seg–sex).
 *     Se pessoal > limite → dia "over"; com justificativa → "justified".
 *   - Relacionamento do dia = max(soma das transações marcadas `relationship`,
 *     soma do actual_cost dos dates feitos no dia). O max evita contar 2x
 *     quando o date também aparece como transação do cartão.
 *   - Guardado no mês = saved_override ?? 0 (só o que o dono informa).
 *     Disponível pra metas = guardado − depósitos em metas feitos no mês.
 */
import type { BankAccount, DateIdea, GoalDeposit, GoalItem, Transaction } from "../../types";

// ---------------------------------------------------------------------------
// Linhas do banco (migration v18)
// ---------------------------------------------------------------------------
export interface SpendSettings {
  couple_id: string;
  weekday_daily_limit: number;
  /** 0=domingo … 6=sábado */
  limit_weekdays: number[];
  relationship_monthly_budget: number;
  leisure_monthly_budget: number;
  daily_limit_excluded_categories: string[];
  /**
   * Dias em que delivery está liberado (0=domingo … 6=sábado). Pedido fora
   * desses dias é "furo" da regra. null/vazio = regra desligada.
   */
  delivery_allowed_weekdays?: number[] | null;
  updated_at?: string;
}

export const DEFAULT_SPEND_SETTINGS: Omit<SpendSettings, "couple_id"> = {
  weekday_daily_limit: 10,
  limit_weekdays: [1, 2, 3, 4, 5],
  delivery_allowed_weekdays: [0, 6],
  relationship_monthly_budget: 1500,
  leisure_monthly_budget: 0,
  daily_limit_excluded_categories: [
    "Moradia",
    "Taxas",
    "Investimentos",
    "Educacao",
    "Saude",
    "Assinaturas",
    "Servicos",
  ],
};

export interface SpendMonth {
  id: string;
  couple_id: string;
  /** yyyy-mm-01 */
  month: string;
  leisure_budget: number | null;
  relationship_budget: number | null;
  saved_override: number | null;
  note: string | null;
}

export interface DayReview {
  id: string;
  couple_id: string;
  /** yyyy-mm-dd */
  date: string;
  justification: string | null;
  relationship: boolean;
  relationship_note: string | null;
}

export interface LeisurePlan {
  id: string;
  couple_id: string;
  /** yyyy-mm-01 */
  month: string;
  name: string;
  emoji: string | null;
  amount: number;
  planned_date: string | null;
  done: boolean;
  created_at: string;
}

export interface CardBill {
  id: string;
  couple_id: string;
  bank_account_id: string;
  external_id: string;
  due_date: string;
  total_amount: number;
  minimum_payment: number | null;
}

// ---------------------------------------------------------------------------
// Classificação inteligente
// ---------------------------------------------------------------------------
export type SpendGroup =
  | "delivery" // iFood, 99Food, Rappi, Zé Delivery, aiqfome, Uber Eats…
  | "ride" // Uber, 99, Cabify, inDrive…
  | "silly" // besteiras: conveniência, doces, lanchinho, tabacaria…
  | "eating_out" // restaurante, bar, padaria, café
  | "market" // supermercado, hortifruti, açougue
  | "subscriptions" // Netflix, Spotify, iCloud…
  | "shopping"
  | "leisure" // cinema, shows, jogos
  | "transport" // combustível, estacionamento, pedágio, ônibus
  | "health"
  | "home" // aluguel, contas de casa
  | "travel"
  | "education"
  | "fees" // tarifas, juros, impostos
  | "transfers"
  | "other";

export interface SpendGroupMeta {
  group: SpendGroup;
  label: string;
  emoji: string;
  /** hue OKLCH pra colorir gráfico (derivar cor com oklch(L C hue)) */
  hue: number;
}

// ---------------------------------------------------------------------------
// Entrada do engine
// ---------------------------------------------------------------------------
export interface SpendInput {
  transactions: Transaction[];
  accounts: BankAccount[];
  dates: DateIdea[];
  settings: SpendSettings;
  months: SpendMonth[];
  reviews: DayReview[];
  leisurePlans: LeisurePlan[];
  bills: CardBill[];
  goalDeposits: GoalDeposit[];
  /** "hoje" injetado (yyyy-mm-dd) pra manter o engine puro/testável */
  today: string;
}

// ---------------------------------------------------------------------------
// Saída do engine
// ---------------------------------------------------------------------------
export type DayStatus =
  | "future" // dia ainda não chegou
  | "empty" // sem gasto nenhum
  | "free" // não é dia de limite (fim de semana) — só informativo
  | "ok" // dia de limite, dentro do teto
  | "over" // estourou e NÃO justificou
  | "justified"; // estourou e justificou

/** Transação já enriquecida pelo engine. */
export interface SpendTx extends Transaction {
  group: SpendGroup;
  /** besteira (manual `silly` ou heurística) */
  isSilly: boolean;
  /** conta nos totais (não ignored, conta não hidden) */
  counts: boolean;
  /** entra no limite diário pessoal */
  countsInDailyLimit: boolean;
  /** rótulo curto pra exibir (merchant || description) */
  label: string;
}

export interface DaySummary {
  /** yyyy-mm-dd */
  date: string;
  /** 0=domingo … 6=sábado */
  weekday: number;
  isLimitDay: boolean;
  status: DayStatus;
  /** todas as despesas que contam */
  total: number;
  income: number;
  /** gasto pessoal sujeito ao limite */
  personal: number;
  /** teto do dia (0 se não é dia de limite) */
  limit: number;
  /** quanto passou do teto (0 se não passou) */
  over: number;
  /** soma das transações marcadas relacionamento */
  relationshipTx: number;
  /** soma do actual_cost dos dates feitos no dia */
  datesCost: number;
  /** max(relationshipTx, datesCost) */
  relationship: number;
  silly: number;
  delivery: number;
  /** delivery pedido num dia em que a regra não libera (0 se a regra está desligada) */
  deliveryBreak: number;
  ride: number;
  transactions: SpendTx[];
  dates: DateIdea[];
  review: DayReview | null;
}

export interface GroupSlice {
  group: SpendGroup;
  label: string;
  emoji: string;
  hue: number;
  total: number;
  count: number;
  /** 0–1 do total de despesas do mês */
  share: number;
  /** top estabelecimentos do grupo */
  merchants: { name: string; total: number; count: number }[];
}

export interface BudgetGauge {
  spent: number;
  budget: number;
  /** budget − spent (pode ser negativo) */
  remaining: number;
  /** 0–1+ (pode passar de 1) */
  pct: number;
}

export interface CardInvoice {
  account: BankAccount;
  /**
   * Fatura aberta agora: lançamentos do cartão ainda não faturados (status
   * "pending" no Open Finance), compras − estornos. NÃO é o "saldo" da Pluggy,
   * que é o limite comprometido inteiro (inclui parcelas futuras).
   */
  currentBalance: number;
  /** Limite comprometido informado pelo banco (inclui parcelas futuras). */
  committedBalance: number;
  /** Lançamentos que compõem a fatura aberta, mais recentes primeiro. */
  openItems: SpendTx[];
  /** Próximo vencimento (o do banco, empurrado mês a mês se já passou). */
  dueDate: string | null;
  /** Fechamento estimado: 7 dias antes do vencimento (padrão dos cartões BR). */
  closingDate: string | null;
  creditLimit: number | null;
  availableLimit: number | null;
  /** 0–1 do limite usado (null se sem limite) */
  usedPct: number | null;
  /** gasto no cartão dentro do mês selecionado */
  monthSpend: number;
  monthCount: number;
  /** faturas fechadas (Pluggy /bills), mais recente primeiro */
  bills: CardBill[];
  /** gasto no cartão por mês (yyyy-mm), mais recente primeiro — fallback quando não há bills */
  history: { month: string; total: number }[];
  /** maiores compras do mês selecionado */
  topPurchases: SpendTx[];
  /** parcelas em aberto vistas no mês */
  installments: SpendTx[];
}

/** Período analisado (datas locais, inclusivas). */
export interface SpendRange {
  /** yyyy-mm-dd */
  from: string;
  /** yyyy-mm-dd */
  to: string;
}

/**
 * Filtro de contas. `null` = todas. Lançamento manual não tem conta: entra
 * quando `includeManual`.
 */
export interface AccountFilter {
  accountIds: string[];
  includeManual: boolean;
}

/** Regra "delivery só nos dias liberados" (padrão: sábado e domingo). */
export interface DeliveryRuleSummary {
  /** há dias liberados configurados */
  active: boolean;
  /** 0=domingo … 6=sábado */
  allowedWeekdays: number[];
  /** pedidos fora dos dias liberados no período, mais recentes primeiro */
  breaks: SpendTx[];
  breakTotal: number;
  /** pedidos nos dias liberados */
  allowedCount: number;
  allowedTotal: number;
  /** dias fora da regra seguidos sem delivery, de hoje (ou do fim do período) pra trás */
  cleanStreak: number;
}

export interface MonthSummary {
  /**
   * yyyy-mm do início do período. Escritas por mês (orçamento, lazer, metas)
   * usam esse mês.
   */
  month: string;
  /** período de fato analisado */
  from: string;
  to: string;
  /** o período é exatamente um mês do dia 1 ao último */
  isFullMonth: boolean;
  /** "novembro de 2026" ou "04 nov – 03 dez" */
  label: string;
  income: number;
  expense: number;
  balance: number;
  /** estornos de cartão no período (já descontados de `expense`) */
  refunds: number;
  /** dinheiro nas contas agora (saldo das contas correntes/poupança, sem cartão) */
  cash: { total: number; accounts: { id: string; name: string; balance: number }[] };
  /** guardado no mês: só o valor informado pelo dono (padrão 0) */
  saved: number;
  savedIsManual: boolean;
  /** depósitos em metas feitos no mês */
  allocated: number;
  /** saved − allocated (mínimo 0) */
  availableToAllocate: number;

  days: DaySummary[];
  /** resumo de hoje (null se o mês selecionado não contém hoje) */
  today: DaySummary | null;

  daily: {
    limit: number;
    limitDays: number;
    daysOk: number;
    daysOver: number;
    daysJustified: number;
    /** estouraram e estão sem justificativa — viram alerta */
    pending: DaySummary[];
    /** dias de limite seguidos dentro do teto, contando de hoje pra trás */
    streak: number;
    avgPersonal: number;
    /** soma do que passou do teto no mês */
    totalOver: number;
  };

  relationship: BudgetGauge & {
    datesCost: number;
    taggedTx: number;
    /** dias com gasto de relacionamento */
    days: DaySummary[];
  };

  leisure: BudgetGauge & {
    /** soma dos planos do mês */
    planned: number;
    plannedDone: number;
    plans: LeisurePlan[];
  };

  groups: GroupSlice[];
  delivery: GroupSlice | null;
  ride: GroupSlice | null;
  silly: { total: number; count: number; transactions: SpendTx[] };
  deliveryRule: DeliveryRuleSummary;

  /**
   * série diária acumulada pra gráfico de área. `day` = posição no período
   * (1, 2, 3…) — num mês cheio coincide com o dia do mês.
   */
  cumulative: { date: string; day: number; spent: number; personal: number; relationship: number }[];
  /** comparação com o período anterior do mesmo tamanho (null se não há dados) */
  previous: { expense: number; deltaPct: number } | null;

  invoices: CardInvoice[];
  /** todas as transações do mês enriquecidas, mais recentes primeiro */
  transactions: SpendTx[];
}

// ---------------------------------------------------------------------------
// API do hook useSpendControl() — o que a UI recebe
// ---------------------------------------------------------------------------
import type { FinancialGoal } from "../../types";

export type TxPatch = Partial<
  Pick<Transaction, "category" | "ignored" | "relationship" | "silly" | "note" | "description" | "amount" | "date" | "type">
>;

export interface NewManualTx {
  amount: number;
  category: string;
  description: string;
  /** yyyy-mm-dd */
  date: string;
  type: "income" | "expense";
  relationship?: boolean;
  silly?: boolean | null;
  note?: string | null;
}

export interface SpendControlApi {
  /** true enquanto qualquer fonte ainda carrega pela primeira vez */
  loading: boolean;
  /** tudo que o engine precisa (já com `today` preenchido) */
  input: SpendInput;
  goals: FinancialGoal[];
  depositsByGoal: Record<string, GoalDeposit[]>;
  /** submetas por meta, na ordem */
  itemsByGoal: Record<string, GoalItem[]>;
  /** existe pelo menos um banco conectado via Open Finance */
  hasBankConnection: boolean;
  /** última vez que o painel buscou no banco (ISO), null se nunca */
  lastBankSync: string | null;
  /** uma sync está rodando */
  syncing: boolean;

  // --- configurações ---
  updateSettings(patch: Partial<Omit<SpendSettings, "couple_id" | "updated_at">>): Promise<void>;
  /** month = yyyy-mm. Cria a linha do mês se não existir. */
  upsertMonth(
    month: string,
    patch: Partial<Pick<SpendMonth, "leisure_budget" | "relationship_budget" | "saved_override" | "note">>
  ): Promise<void>;

  // --- dia ---
  /** Cria/atualiza a revisão do dia (justificativa etc.). */
  saveDayReview(
    date: string,
    patch: Partial<Pick<DayReview, "justification" | "relationship" | "relationship_note">>
  ): Promise<void>;
  /**
   * Marca o dia como "dia de relacionamento": as transações em `txIds` ficam
   * relationship=true, as outras despesas do dia ficam false, e a nota vai
   * pra day_reviews.relationship_note. `txIds` vazio desmarca o dia.
   */
  setRelationshipForDay(date: string, txIds: string[], note: string | null): Promise<void>;

  // --- lançamentos ---
  updateTransaction(id: string, patch: TxPatch): Promise<void>;
  addTransaction(tx: NewManualTx): Promise<void>;
  /** só lançamentos manuais podem ser apagados */
  deleteTransaction(id: string): Promise<void>;

  // --- lazer ---
  addLeisurePlan(plan: Pick<LeisurePlan, "month" | "name" | "amount"> & Partial<Pick<LeisurePlan, "emoji" | "planned_date">>): Promise<void>;
  updateLeisurePlan(id: string, patch: Partial<Pick<LeisurePlan, "name" | "emoji" | "amount" | "planned_date" | "done">>): Promise<void>;
  deleteLeisurePlan(id: string): Promise<void>;

  // --- dates ---
  /** Atualiza o gasto real de um date (date_ideas.actual_cost). */
  updateDateCost(dateId: string, actualCost: number | null): Promise<void>;

  // --- metas ---
  addGoal(goal: NewGoal): Promise<void>;
  updateGoal(
    id: string,
    patch: Partial<Pick<FinancialGoal, "name" | "target_amount" | "emoji" | "deadline" | "target_mode">>
  ): Promise<void>;
  deleteGoal(id: string): Promise<void>;
  addGoalItem(goalId: string, item: NewGoalItem): Promise<void>;
  updateGoalItem(id: string, patch: Partial<Pick<GoalItem, "name" | "emoji" | "target_amount" | "done">>): Promise<void>;
  deleteGoalItem(id: string): Promise<void>;
  /** Categorias da Lista (cômodos) que uma meta pode seguir. */
  listWishlistCategories(): Promise<WishlistCategoryOption[]>;
  /**
   * Liga a meta às categorias da Lista: os itens viram submetas (com link e
   * foto) e seguem sincronizados. Categorias desmarcadas saem. Devolve
   * quantas submetas novas entraram.
   */
  linkGoalToWishlist(goalId: string, categories: string[]): Promise<number>;
  /**
   * `month` (yyyy-mm): mês ao qual o depósito pertence. Se for um mês que já
   * passou, o depósito é datado no último dia dele, pra consumir o "guardado"
   * daquele mês (e não o de hoje).
   */
  addDeposit(goalId: string, amount: number, note?: string, month?: string, itemId?: string | null): Promise<void>;
  deleteDeposit(depositId: string): Promise<void>;

  // --- banco ---
  syncBank(): Promise<void>;
  /** Recarrega tudo (lançamentos, contas, metas, ajustes) sem falar com o banco. */
  refresh(): Promise<void>;
}

export interface NewGoalItem {
  name: string;
  emoji?: string | null;
  target_amount: number;
}

/** Categoria da Lista (ex.: "Cozinha") que uma meta pode seguir. */
export interface WishlistCategoryOption {
  value: string;
  label: string;
  emoji: string;
  /** quantos itens (não desistidos) tem na Lista */
  count: number;
}

export interface NewGoal {
  name: string;
  /** ignorado quando target_mode = 'sum' (vira a soma das submetas) */
  target_amount: number;
  emoji?: string | null;
  deadline?: string | null;
  target_mode?: "manual" | "sum";
  items?: NewGoalItem[];
}

/** Props padrão de toda seção do painel. */
export interface SectionProps {
  summary: MonthSummary;
  api: SpendControlApi;
  /** yyyy-mm selecionado */
  month: string;
  /** abre o detalhe do dia (DaySheet), gerenciado pela página */
  onOpenDay: (date: string) => void;
  /** troca de aba do painel */
  onNavigate: (tab: SpendTab) => void;
}

export type SpendTab =
  | "overview"
  | "daily"
  | "statement"
  | "relationship"
  | "leisure"
  | "radar"
  | "cards"
  | "goals";
