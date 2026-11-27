/**
 * Categoria do app a partir da descrição da fatura (mesmas regras da sync do
 * Open Finance, versão só-descrição). Puro.
 */
const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

const RULES: Array<[RegExp, string]> = [
  [/ifood|ifd\*|rappi|99 ?food|ze ?delivery|aiq ?fome|uber ?\*? ?eats|delivery|restaurante|lanchonete|padaria|panificadora|pizzaria|hamburgueria|burger|mc ?donald|bk |subway|outback|cafe|cafeteria|churrascaria|sushi|acai|cantina/, "Alimentacao"],
  [/mercado(?! ?livre| ?pago)|supermerc|atacad|assai|carrefour|pao de acucar|hortifruti|sacolao|acougue/, "Alimentacao"],
  [/uber|99 ?app|99pop|99 tecnologia|99 \*|cabify|posto|combustiv|shell|ipiranga|petrobras|br mania|estaciona|pedagio|sem parar|conectcar|veloe|metro|bilhete unico|onibus/, "Transporte"],
  [/netflix|spotify|disney|hbo|max\.com|prime video|amazon prime|youtube|deezer|apple\.com|icloud|google (one|storage|play)|globoplay|paramount|chatgpt|openai|anthropic|claude/, "Assinaturas"],
  [/farmacia|drogaria|droga ?raia|drogasil|pague menos|panvel|hospital|clinica|laborat|odonto|dentista|unimed|amil|hapvida/, "Saude"],
  [/aluguel|condominio|enel|light s|cemig|copel|sabesp|cedae|comgas|energia|agua e esgoto|iptu/, "Moradia"],
  [/vivo|claro|tim celular|net servicos|internet|telefonica/, "Servicos"],
  [/cinema|ingresso|sympla|eventim|ticketmaster|show|teatro|steam|playstation|xbox|nintendo/, "Lazer"],
  [/escola|faculdade|universidade|curso|udemy|alura|colegio/, "Educacao"],
  [/hotel|airbnb|booking|latam|gol linhas|azul linhas|decolar|passagem|123milhas/, "Viagem"],
  [/amazon|mercado ?livre|mercadolivre|shopee|shein|aliexpress|magalu|magazine|americanas|renner|riachuelo|c&a|zara|centauro|netshoes|kabum|casas bahia|leroy|boticario|natura|sephora/, "Compras"],
  [/iof|tarifa|anuidade|juros|multa|encargo|imposto/, "Taxas"],
  [/pix|ted|doc |transf/, "Transferencias"],
];

export function categorizeDescription(description: string): string {
  const d = norm(description);
  for (const [re, cat] of RULES) if (re.test(d)) return cat;
  return "Outros";
}
