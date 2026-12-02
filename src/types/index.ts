export interface Movie {
  id: string;
  user_id: string;
  tmdb_id: number;
  title: string;
  original_title: string;
  poster_path: string | null;
  backdrop_path: string | null;
  overview: string;
  release_year: number;
  genres: string[];
  tmdb_score: number;
  director: string | null;
  cast: string[];
  status: "want_to_watch" | "watching" | "watched";
  personal_rating: number | null;
  created_at: string;
  updated_at: string;
}

export interface Series {
  id: string;
  user_id: string;
  tmdb_id: number;
  title: string;
  original_title: string;
  poster_path: string | null;
  backdrop_path: string | null;
  overview: string;
  first_air_year: number;
  genres: string[];
  tmdb_score: number;
  director: string | null;
  cast: string[];
  status: "want_to_watch" | "watching" | "watched";
  current_season: number | null;
  current_episode: number | null;
  personal_rating: number | null;
  created_at: string;
  updated_at: string;
}

export type DateCostTier = 1 | 2 | 3;

export interface DateIdea {
  id: string;
  user_id: string;
  name: string;
  address: string | null;
  date_time: string | null;
  expected_weather: "sunny" | "rainy" | "snowy" | "cloudy" | null;
  maps_link: string | null;
  place_name: string | null;
  place_photos: string[];
  status: "idea" | "scheduled" | "done";
  /** 1=barato, 2=médio, 3=caro. Null = sem categoria. */
  cost_tier: DateCostTier | null;
  /** Previsão de gasto (planejamento). */
  estimated_cost: number | null;
  /** Gasto real (preenche após marcar done). */
  actual_cost: number | null;
  created_at: string;
  updated_at: string;
}

export interface DateTierMeta {
  label: string;
  emoji: string;
  ring: string;
  bg: string;
  text: string;
  border: string;
}

export const DATE_TIER_META: Record<DateCostTier, DateTierMeta> = {
  1: {
    label: "Barato",
    emoji: "🪙",
    ring: "ring-teal-500/30",
    bg: "bg-teal-500/10",
    text: "text-teal-400",
    border: "border-teal-500/30",
  },
  2: {
    label: "Médio",
    emoji: "🍷",
    ring: "ring-amber-500/30",
    bg: "bg-amber-500/10",
    text: "text-amber-400",
    border: "border-amber-500/30",
  },
  3: {
    label: "Caro",
    emoji: "💎",
    ring: "ring-rose-500/30",
    bg: "bg-rose-500/10",
    text: "text-rose-400",
    border: "border-rose-500/30",
  },
};

export const DEFAULT_DATE_TIER_LIMITS: Record<DateCostTier, number> = { 1: 120, 2: 250, 3: 400 };
export const DEFAULT_DATE_MONTHLY_QUOTA: Record<DateCostTier, number> = { 1: 1, 2: 2, 3: 1 };
export const DEFAULT_DATE_MONTHLY_BUDGET = 2000;

export interface Transaction {
  id: string;
  user_id: string;
  amount: number;
  category: string;
  description: string;
  date: string;
  type: "income" | "expense";
  created_at: string;
  /** 'manual' (digitado no app) | 'open_finance' (importado do banco) */
  source?: "manual" | "open_finance" | "import";
  /** importação de fatura que criou o lançamento (pra desfazer inteira) */
  import_batch?: string | null;
  external_id?: string | null;
  bank_account_id?: string | null;
  status?: "posted" | "pending";
  merchant?: string | null;
  /** Parcela do cartão, ex: "2/10" */
  installment?: string | null;
  raw_category?: string | null;
  /** Fora dos totais (pagamento de fatura, transferência entre contas próprias…) */
  ignored?: boolean;
  /** Casal editou categoria/ignored na mão — a sync não sobrescreve */
  user_edited?: boolean;
  /** Gasto do relacionamento (Controle de Gastos) */
  relationship?: boolean;
  /** Besteira: null/undefined = automático, true/false = decisão manual */
  silly?: boolean | null;
  /** Observação / justificativa do lançamento */
  note?: string | null;
  /** Data e hora exatas da compra, quando o banco manda (v22) */
  occurred_at?: string | null;
}

export interface BankConnection {
  id: string;
  couple_id: string;
  user_id: string;
  item_id: string;
  connector_id: number | null;
  connector_name: string;
  connector_image_url: string | null;
  connector_color: string | null;
  status: string | null;
  execution_status: string | null;
  last_error: string | null;
  consent_expires_at: string | null;
  last_synced_at: string | null;
  sync_status: "idle" | "syncing" | "error";
  created_at: string;
  updated_at: string;
}

export interface BankAccount {
  id: string;
  couple_id: string;
  /** null em cartão manual (fatura importada por arquivo) */
  connection_id: string | null;
  /** cartão criado pelo dono, sem Open Finance */
  manual?: boolean;
  external_id: string;
  type: "BANK" | "CREDIT";
  subtype: string | null;
  name: string;
  number_last4: string | null;
  balance: number | null;
  currency_code: string;
  credit_limit: number | null;
  available_credit_limit: number | null;
  bill_due_date: string | null;
  hidden: boolean;
  created_at: string;
  updated_at: string;
}

export interface FinancialGoal {
  id: string;
  user_id: string;
  name: string;
  target_amount: number;
  current_amount: number;
  deadline: string | null;
  emoji: string | null;
  /** 1=baixa, 2=média (default), 3=alta. Drives smart allocation. */
  priority: number;
  /** 'manual' = valor digitado · 'sum' = soma das submetas */
  target_mode?: "manual" | "sum";
  /** categorias da Lista que viram submetas automaticamente (v25) */
  wishlist_categories?: string[] | null;
  created_at: string;
  updated_at: string;
}

/** Submeta (ex.: "Sofá" dentro de "Morar juntos"). */
export interface GoalItem {
  id: string;
  couple_id: string;
  goal_id: string;
  name: string;
  emoji: string | null;
  target_amount: number;
  current_amount: number;
  /** já comprado / resolvido */
  done: boolean;
  sort_order: number;
  /** link do produto (vem da Lista) */
  link?: string | null;
  /** foto do produto (vem da Lista) */
  image_url?: string | null;
  /** cômodo / grupo (rótulo da categoria da Lista) */
  section?: string | null;
  /** item da Lista ligado a essa submeta — mudanças sincronizam nos dois sentidos */
  wishlist_item_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface GoalDeposit {
  id: string;
  user_id: string;
  goal_id: string;
  /** submeta que recebeu o depósito (null = meta geral) */
  item_id?: string | null;
  amount: number;
  note: string | null;
  created_at: string;
}

// =============================================================================
// GALLERY
// =============================================================================

export type GalleryLayout = "masonry" | "mosaic" | "collage" | "grid";

export interface GalleryAlbum {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  layout: GalleryLayout;
  cover_photo_id: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface GalleryPhoto {
  id: string;
  user_id: string;
  album_id: string;
  storage_path: string;
  public_url: string;
  width: number;
  height: number;
  caption: string | null;
  sort_order: number;
  created_at: string;
}

export const GALLERY_LAYOUTS: { value: GalleryLayout; label: string; description: string }[] = [
  { value: "masonry", label: "Mosaico", description: "Alturas variadas, estilo Pinterest" },
  { value: "mosaic", label: "Mural", description: "Retângulos em blocos irregulares" },
  { value: "collage", label: "Colagem", description: "Sobreposição com rotações sutis" },
  { value: "grid", label: "Grade", description: "Quadrados uniformes, minimalista" },
];

// =============================================================================
// LETTERS
// =============================================================================

export type LetterMood =
  | "amor"
  | "saudade"
  | "celebracao"
  | "desabafo"
  | "apoio"
  | "desculpas"
  | "outro";

export interface Letter {
  id: string;
  user_id: string;
  title: string;
  body: string;
  author: string | null;
  recipient: string | null;
  mood: LetterMood;
  /** Sealed letter — only readable when Date.now() >= unlock_at. Null = always open. */
  unlock_at: string | null;
  created_at: string;
  updated_at: string;
}

export const LETTER_MOODS: { value: LetterMood; label: string; emoji: string; tone: string }[] = [
  { value: "amor",       label: "Declaração",  emoji: "💌", tone: "coral" },
  { value: "saudade",    label: "Saudade",     emoji: "🌙", tone: "plum" },
  { value: "celebracao", label: "Celebração",  emoji: "🎉", tone: "gold" },
  { value: "desabafo",   label: "Desabafo",    emoji: "🌧️", tone: "teal" },
  { value: "apoio",      label: "Apoio",       emoji: "🤝", tone: "gold" },
  { value: "desculpas",  label: "Desculpas",   emoji: "🕊️", tone: "teal" },
  { value: "outro",      label: "Outro",       emoji: "✉️", tone: "coral" },
];

export const LETTER_MOOD_MAP: Record<
  LetterMood,
  { label: string; emoji: string; tone: string }
> = (() => {
  const map = {} as Record<LetterMood, { label: string; emoji: string; tone: string }>;
  for (const m of LETTER_MOODS) {
    map[m.value] = { label: m.label, emoji: m.emoji, tone: m.tone };
  }
  return map;
})();

export type WeatherIcon = "sunny" | "rainy" | "snowy" | "cloudy";

export const WEATHER_EMOJI: Record<WeatherIcon, string> = {
  sunny: "\u2600\uFE0F",
  rainy: "\uD83C\uDF27\uFE0F",
  snowy: "\u2744\uFE0F",
  cloudy: "\uD83C\uDF24\uFE0F",
};

export const EXPENSE_CATEGORIES = [
  "Alimentacao",
  "Transporte",
  "Moradia",
  "Lazer",
  "Saude",
  "Educacao",
  "Compras",
  "Viagem",
  "Assinaturas",
  "Servicos",
  "Taxas",
  "Transferencias",
  "Investimentos",
  "Salario",
  "Outros",
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

// =============================================================================
// MIMOS
// =============================================================================

// Category is now a free-form string (built-in defaults + user-created customs).
// The DB no longer enforces a CHECK constraint — validation is app-side.
export type MimoCategory = string;

export interface MimoCategoryDef {
  value: MimoCategory;
  label: string;
  emoji: string;
  custom?: boolean;
}

export interface MimoCustomCategoryRow {
  id: string;
  user_id: string;
  value: string;
  label: string;
  emoji: string;
  created_at: string;
}

export interface Mimo {
  id: string;
  user_id: string;
  category: MimoCategory;
  brand: string;
  name: string;
  link: string | null;
  image_url: string | null;
  owned: boolean;
  finished: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export const DEFAULT_MIMO_CATEGORIES: MimoCategoryDef[] = [
  { value: "olhos", label: "Olhos", emoji: "👁️" },
  { value: "iluminador", label: "Iluminador", emoji: "✨" },
  { value: "rosto", label: "Rosto", emoji: "💆" },
  { value: "blush", label: "Blush", emoji: "🌸" },
  { value: "boca", label: "Boca", emoji: "💋" },
  { value: "skin_care", label: "Skin Care", emoji: "🧴" },
  { value: "corpo", label: "Corpo", emoji: "🫧" },
  { value: "acessorios", label: "Acessorios", emoji: "👜" },
  { value: "piercings", label: "Piercings", emoji: "💎" },
];

export const DEFAULT_MIMO_CATEGORY_MAP: Record<string, MimoCategoryDef> = Object.fromEntries(
  DEFAULT_MIMO_CATEGORIES.map((c) => [c.value, c])
);

// Fallback used when a category value is unknown (e.g. legacy row for a deleted custom cat).
export const UNKNOWN_MIMO_CATEGORY: MimoCategoryDef = {
  value: "__unknown__",
  label: "Outros",
  emoji: "✨",
};

/** Slug helper: "Cílios postiços!" → "cilios_posticos" */
export function slugifyCategory(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}

// =============================================================================
// WISHLIST (Coisas que queremos comprar)
// =============================================================================

export type WishlistCategory = string;

export type WishlistPriority = "baixa" | "media" | "alta";
export type WishlistStatus = "querendo" | "comprado" | "desistido";

export interface WishlistCategoryDef {
  value: WishlistCategory;
  label: string;
  emoji: string;
  custom?: boolean;
}

export interface WishlistCustomCategoryRow {
  id: string;
  user_id: string;
  value: string;
  label: string;
  emoji: string;
  created_at: string;
}

export interface WishlistItem {
  id: string;
  user_id: string;
  category: WishlistCategory;
  name: string;
  brand: string | null;
  link: string | null;
  image_url: string | null;
  price: number | null;
  priority: WishlistPriority;
  status: WishlistStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export const DEFAULT_WISHLIST_CATEGORIES: WishlistCategoryDef[] = [
  { value: "casa", label: "Casa", emoji: "🏠" },
  { value: "eletronicos", label: "Eletrônicos", emoji: "📱" },
  { value: "roupas", label: "Roupas", emoji: "👕" },
  { value: "viagem", label: "Viagem", emoji: "✈️" },
  { value: "hobbies", label: "Hobbies", emoji: "🎨" },
  { value: "outros", label: "Outros", emoji: "🛒" },
];

export const DEFAULT_WISHLIST_CATEGORY_MAP: Record<string, WishlistCategoryDef> =
  Object.fromEntries(DEFAULT_WISHLIST_CATEGORIES.map((c) => [c.value, c]));

export const UNKNOWN_WISHLIST_CATEGORY: WishlistCategoryDef = {
  value: "__unknown__",
  label: "Outros",
  emoji: "🛒",
};

// =============================================================================
// BABY NAMES (Nomes dos nossos filhos)
// =============================================================================

export type BabyGender = "menino" | "menina" | "unissex";

export interface BabyName {
  id: string;
  user_id: string;
  name: string;
  gender: BabyGender;
  favorite: boolean;
  origin: string | null;
  notes: string | null;
  created_at: string;
}

export const BABY_GENDERS: { value: BabyGender; label: string; emoji: string }[] = [
  { value: "menino", label: "Menino", emoji: "👦" },
  { value: "menina", label: "Menina", emoji: "👧" },
  { value: "unissex", label: "Unissex", emoji: "🤍" },
];

// =============================================================================
// COUPLE (shared workspace)
// =============================================================================

export interface Couple {
  id: string;
  name: string;
  start_date: string | null;
  logo_url: string | null;
  /** OKLCH hue (0-359). Null = coral (default). */
  accent_hue: number | null;
  /** Nome da pessoa que usa o iPhone — usado em push notifications. */
  iphone_partner_name: string | null;
  /** Nome da pessoa que usa o Android — usado em push notifications. */
  android_partner_name: string | null;
  /** Quanto o casal pode guardar por mês. Habilita o smart allocator. */
  monthly_capacity: number | null;
  /** Teto R$ por tier de rolê. Chaves "1"/"2"/"3" = barato/médio/caro. */
  date_tier_limits: Record<string, number> | null;
  /** Quota MENSAL de rolês por tier (nome legado "weekly"). */
  date_weekly_quota: Record<string, number> | null;
  /** Teto total R$ de gasto com dates por mês. */
  date_monthly_budget: number | null;
  created_at: string;
  updated_at: string;
}

export interface CoupleMember {
  couple_id: string;
  user_id: string;
  display_name: string | null;
  avatar_color: string | null;
  joined_at: string;
}

export interface CoupleInvite {
  code: string;
  couple_id: string;
  created_by: string;
  expires_at: string;
  used_at: string | null;
  used_by: string | null;
  created_at: string;
}
