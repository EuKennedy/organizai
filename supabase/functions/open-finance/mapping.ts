// Funções puras: Pluggy → linhas da tabela `transactions`.
// Sem dependência de Deno, pra dar pra testar com node/tsx.

export interface PluggyAccount {
  id: string;
  type: "BANK" | "CREDIT";
  subtype?: string | null;
  name: string;
  marketingName?: string | null;
  number?: string | null;
  balance?: number | null;
  currencyCode?: string | null;
  creditData?: {
    creditLimit?: number | null;
    availableCreditLimit?: number | null;
    balanceDueDate?: string | null;
  } | null;
}

export interface PluggyTransaction {
  id: string;
  description: string;
  descriptionRaw?: string | null;
  amount: number;
  amountInAccountCurrency?: number | null;
  date: string;
  type?: "DEBIT" | "CREDIT";
  status?: "PENDING" | "POSTED";
  category?: string | null;
  categoryId?: string | null;
  merchant?: { name?: string | null; businessName?: string | null } | null;
  creditCardMetadata?: {
    installmentNumber?: number | null;
    totalInstallments?: number | null;
    purchaseDate?: string | null;
    transactionDateTime?: string | null;
  } | null;
}

export interface PluggyCategory {
  id: string;
  description: string;
  parentId?: string | null;
}

/** id → cadeia de descrições, da raiz até a folha ("Transfers" > "Credit card payment"). */
export type CategoryIndex = Map<string, string[]>;

export function buildCategoryIndex(categories: PluggyCategory[]): CategoryIndex {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const index: CategoryIndex = new Map();
  for (const c of categories) {
    const chain: string[] = [];
    let cur: PluggyCategory | undefined = c;
    let guard = 0;
    while (cur && guard++ < 6) {
      chain.unshift(cur.description);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    index.set(c.id, chain);
  }
  return index;
}

export interface TransactionRow {
  external_id: string;
  amount: number;
  type: "income" | "expense";
  category: string;
  raw_category: string | null;
  description: string;
  merchant: string | null;
  date: string;
  status: "posted" | "pending";
  installment: string | null;
  ignored: boolean;
  /** Quando aconteceu, com horário se o banco mandar (ISO). */
  occurred_at: string | null;
}

/** Instante mais preciso que a Pluggy entrega (cartão costuma ter horário). */
export function occurredAt(tx: PluggyTransaction): string | null {
  for (const candidate of [tx.creditCardMetadata?.transactionDateTime, tx.date]) {
    if (typeof candidate === "string" && !Number.isNaN(new Date(candidate).getTime())) return candidate;
  }
  return null;
}

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

// Categorias da Pluggy (inglês) → categorias do app.
// Ordem importa: a primeira regra que bater na cadeia (folha → raiz) ganha.
const PLUGGY_RULES: Array<[RegExp, string]> = [
  [/airport|airline|accommodation|mileage|bus tickets|travel/, "Viagem"],
  [/education|university|school|kindergarten|online courses/, "Educacao"],
  [/food|eating out|groceries|delivery|restaurant/, "Alimentacao"],
  [/transportation|taxi|ride|gas station|parking|toll|vehicle|automotive|car rental|bicycle|public transport/, "Transporte"],
  [/housing|rent|houseware|utilities|urban land|electricity|water/, "Moradia"],
  [/health|pharmacy|dentist|hospital|optometry|clinic/, "Saude"],
  [/digital services|streaming|software/, "Assinaturas"],
  [/leisure|ticket|cinema|theater|concert|stadium|landmark|gambling|sports/, "Lazer"],
  [/shopping|clothing|electronics|bookstore|pet|department/, "Compras"],
  [/salary|pro-labore/, "Salario"],
  [/investment/, "Investimentos"],
  [/bank fees|taxes|tax|interest|insurance|legal obligations|loans|financing/, "Taxas"],
  [/transfer/, "Transferencias"],
  [/services|telecom|internet|mobile/, "Servicos"],
];

// Fallback por palavra-chave na descrição (quando a Pluggy não categoriza).
const DESCRIPTION_RULES: Array<[RegExp, string]> = [
  [/ifood|rappi|restaurante|lanchonete|padaria|panificadora|pizzaria|hamburgueria|burger|mc ?donald|bk |subway|outback|cafe|cafeteria|churrascaria|sushi|acai/, "Alimentacao"],
  [/mercado|supermerc|atacad|assai|carrefour|pao de acucar|hortifruti|sacolao|acougue/, "Alimentacao"],
  [/uber|99 ?app|99pop|99 tecnologia|cabify|posto|combustiv|shell|ipiranga|petrobras|br mania|estaciona|pedagio|sem parar|conectcar|veloe|metro|bilhete unico|onibus/, "Transporte"],
  [/netflix|spotify|disney|hbo|max\.com|prime video|amazon prime|youtube|deezer|apple\.com|icloud|google (one|storage|play)|globoplay|paramount|chatgpt|openai|anthropic|claude/, "Assinaturas"],
  [/farmacia|drogaria|droga ?raia|drogasil|pague menos|panvel|hospital|clinica|laborat|odonto|dentista|unimed|amil|hapvida/, "Saude"],
  [/aluguel|condominio|enel|light s|cemig|copel|sabesp|cedae|comgas|energia|agua e esgoto|iptu/, "Moradia"],
  [/vivo|claro|tim celular|net servicos|internet|telefonica/, "Servicos"],
  [/cinema|ingresso|sympla|eventim|ticketmaster|show|teatro|steam|playstation|xbox|nintendo/, "Lazer"],
  [/escola|faculdade|universidade|curso|udemy|alura|colegio/, "Educacao"],
  [/hotel|airbnb|booking|latam|gol linhas|azul linhas|decolar|passagem|123milhas/, "Viagem"],
  [/amazon|mercado ?livre|mercadolivre|shopee|shein|aliexpress|magalu|magazine|americanas|renner|riachuelo|c&a|zara|centauro|netshoes|kabum|casas bahia|leroy/, "Compras"],
  [/iof|tarifa|anuidade|juros|multa|encargo|imposto|darf|das /, "Taxas"],
  [/salario|folha de pagamento|pro.?labore|proventos/, "Salario"],
  [/pix|ted|doc |transf/, "Transferencias"],
];

// O que NÃO deve entrar nos totais pra não contar o mesmo gasto duas vezes.
const IGNORE_CATEGORY = /credit card payment|same person transfer|investment/;
const IGNORE_DESCRIPTION =
  /pagamento (de |da )?fatura|pgto\.? ?fatura|pag\.? ?fatura|fatura (do )?cartao|pagamento recebido|pagto cartao|pagamento cartao|aplicacao|resgate|rdb|cdb|tesouro direto|poupanca automatica|transf(erencia)? (entre|mesma) (contas|titularidade)/;
const REFUND = /estorno|reembolso|cancelamento|devolucao|chargeback|cashback/;

export function mapCategory(
  chain: string[] | undefined,
  rawCategory: string | null | undefined,
  description: string,
  type: "income" | "expense"
): string {
  const parts = [...(chain ?? []), rawCategory ?? ""].filter(Boolean).map(norm).reverse();
  for (const part of parts) {
    for (const [re, cat] of PLUGGY_RULES) {
      if (re.test(part)) {
        // Salário só faz sentido como receita.
        if (cat === "Salario" && type !== "income") continue;
        return cat;
      }
    }
  }
  const d = norm(description);
  for (const [re, cat] of DESCRIPTION_RULES) {
    if (re.test(d)) {
      if (cat === "Salario" && type !== "income") continue;
      return cat;
    }
  }
  return "Outros";
}

/** Data da transação no fuso de São Paulo (yyyy-mm-dd). */
export function toLocalDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export function last4(number: string | null | undefined): string | null {
  if (!number) return null;
  const digits = number.replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : digits || null;
}

function cleanDescription(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

export function mapTransaction(
  account: Pick<PluggyAccount, "type">,
  tx: PluggyTransaction,
  categories: CategoryIndex
): TransactionRow | null {
  const amount = Number(tx.amountInAccountCurrency ?? tx.amount);
  if (!Number.isFinite(amount) || amount === 0) return null;

  // Convenção da Pluggy:
  //   BANK   → negativo = saída, positivo = entrada
  //   CREDIT → positivo = compra (dívida aumenta), negativo = pagamento/estorno
  const isCard = account.type === "CREDIT";
  const outflow = isCard ? amount > 0 : amount < 0;

  const description = cleanDescription(tx.description || tx.descriptionRaw || "");
  const merchant = tx.merchant?.businessName || tx.merchant?.name || null;
  const chain = tx.categoryId ? categories.get(tx.categoryId) : undefined;
  const chainText = norm([...(chain ?? []), tx.category ?? ""].join(" > "));
  const descText = norm(`${description} ${tx.descriptionRaw ?? ""}`);

  let type: "income" | "expense" = outflow ? "expense" : "income";
  let ignored = IGNORE_CATEGORY.test(chainText) || IGNORE_DESCRIPTION.test(descText);

  // Crédito no cartão: estorno conta como entrada; o resto é pagamento da
  // fatura (já contado do lado da conta corrente) → ignora.
  if (isCard && !outflow) {
    if (REFUND.test(descText)) {
      type = "income";
    } else {
      ignored = true;
    }
  }

  const category = mapCategory(chain, tx.category, `${merchant ?? ""} ${description}`, type);

  const n = tx.creditCardMetadata?.installmentNumber;
  const total = tx.creditCardMetadata?.totalInstallments;
  const installment = n && total && total > 1 ? `${n}/${total}` : null;

  return {
    external_id: tx.id,
    amount: Math.round(Math.abs(amount) * 100) / 100,
    type,
    category,
    raw_category: chain?.join(" > ") ?? tx.category ?? null,
    description: description || merchant || category,
    merchant,
    date: toLocalDate(tx.date),
    status: tx.status === "PENDING" ? "pending" : "posted",
    installment,
    ignored,
    occurred_at: occurredAt(tx),
  };
}
