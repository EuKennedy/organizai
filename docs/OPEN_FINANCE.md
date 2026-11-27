# Open Finance (Pluggy + MeuPluggy)

Conecta conta corrente, poupança e cartão de crédito via Open Finance. As
transações entram sozinhas em **Despesas**, já categorizadas, sem digitar nada.

## Como funciona

```
Banco ──(Open Finance, consentimento no app do banco)──> MeuPluggy
MeuPluggy ──(OAuth, 1x por banco)──> sua app na Pluggy
Pluggy ──(webhook / cron diário)──> Edge Function `open-finance` ──> Supabase
OrganizAI (browser) ──> só lê do Supabase
```

- **Somente leitura.** O consentimento do Open Finance não permite mover dinheiro.
- **O `client_secret` da Pluggy fica só na Edge Function.** O browser nunca vê.
- **RLS:** `bank_connections` / `bank_accounts` são só leitura pro casal; quem
  escreve é a Edge Function (service role). O casal só pode mudar `hidden`.
- Guardamos só os 4 últimos dígitos de conta/cartão.
- Transações importadas **não** disparam push nem entram no feed da home.

## Setup (uma vez só)

### 1. MeuPluggy (seus bancos)
1. Crie a conta em <https://meu.pluggy.ai>.
2. Conecte lá cada banco/cartão. A autorização acontece no app do próprio banco.

### 2. Pluggy (a "app" do OrganizAI)
1. Crie a conta em <https://dashboard.pluggy.ai>.
2. Crie uma **Application** (Development serve).
3. Em **Connectors**, habilite **MeuPluggy**.
4. Em **Connect / Allowed origins**, adicione `http://localhost:5173` e
   `https://SEU_USUARIO.github.io`. Se faltar, o widget mostra
   "Domínio não autorizado".
5. Copie o **Client ID** e o **Client Secret**. O secret expira em 180 dias,
   então anote pra renovar.
6. *(Opcional)* Em **Webhooks**, gere um signing secret (`whsec_...`).

### 3. Banco de dados
No Supabase → SQL Editor, rode `supabase/migration_v17_open_finance.sql`.
Ela é idempotente, então pode rodar de novo sem problema.

### 4. Edge Function
```bash
npx supabase login
npx supabase link --project-ref SEU_PROJECT_REF

npx supabase secrets set \
  PLUGGY_CLIENT_ID=xxx \
  PLUGGY_CLIENT_SECRET=xxx \
  OPEN_FINANCE_WEBHOOK_TOKEN=$(openssl rand -hex 24) \
  OPEN_FINANCE_CRON_SECRET=$(openssl rand -hex 24)
# opcional: PLUGGY_WEBHOOK_SIGNING_SECRET=whsec_xxx

npx supabase functions deploy open-finance --no-verify-jwt
```
O `--no-verify-jwt` é necessário porque o webhook da Pluggy não manda JWT. A
função valida o token do usuário por conta própria em todas as ações do app.

### 5. Sync diária (opcional, rede de segurança)
O webhook já sincroniza quando o banco atualiza. Pra ter também um cron diário
(06:30 BRT), rode no SQL Editor com o **mesmo** valor do `OPEN_FINANCE_CRON_SECRET`:
```sql
select vault.create_secret('https://SEU_PROJECT_REF.supabase.co/functions/v1/open-finance', 'organizai_open_finance_url');
select vault.create_secret('VALOR_DO_OPEN_FINANCE_CRON_SECRET', 'organizai_open_finance_cron_secret');
```
O agendamento precisa da extensão `pg_cron`. Se ela não estiver ativa, ative em
Database → Extensions e rode a migration v17 de novo.

### 6. No app
**Despesas → Conectar banco → MeuPluggy → login → escolha o banco.** Repita uma
vez para cada banco. A primeira importação puxa até 12 meses.

## Regras de importação

| Situação | Como entra |
|---|---|
| Débito na conta / compra no cartão | Despesa |
| Crédito na conta | Receita |
| Estorno no cartão | Receita |
| Pagamento de fatura (conta e cartão) | **Fora dos totais** (senão conta o gasto 2x) |
| Transferência entre contas suas, aplicação/resgate | **Fora dos totais** |
| Compra pendente | Entra com selo "pendente"; some se o banco cancelar |

- A categoria usa a da Pluggy quando ela vem. Se não vier, cai em palavras-chave
  da descrição (iFood → Alimentação, Uber → Transporte...).
- Tocar num lançamento importado permite trocar a categoria ou tirar dos totais.
  **Essa edição nunca é sobrescrita pela sync.**
- O ícone de olho numa conta tira a conta inteira dos totais (ex.: poupança).
- Desconectar revoga o consentimento na Pluggy. Dá pra escolher manter ou apagar
  o histórico importado.

## Testando sem banco real
Coloque `VITE_PLUGGY_INCLUDE_SANDBOX=true` no `.env.local`. O widget passa a
mostrar o **Pluggy Bank** (sandbox): usuário `user-ok`, senha `password-ok`,
MFA `123456`.

## Arquivos
- `supabase/migration_v17_open_finance.sql`: tabelas, RLS, upsert, cron
- `supabase/functions/open-finance/index.ts`: token, sync, webhook, cron
- `supabase/functions/open-finance/mapping.ts`: Pluggy → transação (testes em `mapping_test.ts`, rode com `deno test`)
- `src/components/finance/bank-connections.tsx`: UI de contas conectadas
- `src/hooks/use-open-finance.ts`, `src/lib/open-finance.ts`
