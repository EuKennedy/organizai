# Open Finance (Pluggy + MeuPluggy)

Conecta conta corrente, poupança e cartão de crédito via Open Finance. As
transações entram sozinhas em **Despesas**, já categorizadas, sem digitar nada.

## Como funciona

```
Banco ──(Open Finance, consentimento no app do banco)──> MeuPluggy
MeuPluggy ──(OAuth, 1x por banco)──> sua app na Pluggy
Pluggy ──(cron diário / webhook)──> Edge Function `open-finance` ──> Supabase
OrganizAI (browser) ──> só lê do Supabase
```

- **Somente leitura.** O consentimento do Open Finance não permite mover dinheiro.
- **O `client_secret` da Pluggy fica criptografado no Supabase Vault.** Só a Edge
  Function lê. O browser manda uma vez (no cadastro) e nunca mais vê.
- **RLS:** `bank_connections` / `bank_accounts` são só leitura pro casal; quem
  escreve é a Edge Function (service role). O casal só pode mudar `hidden`.
- Guardamos só os 4 últimos dígitos de conta/cartão.
- Transações importadas **não** disparam push nem entram no feed da home.

## Setup (uma vez só)

### 1. Banco de dados e função (já feito na instância principal)
1. No Supabase → SQL Editor, rode `supabase/migration_v17_open_finance.sql` e
   depois `supabase/migration_v18_spend_control.sql`. São idempotentes.
   A v17 já gera os segredos internos (token do webhook e do cron) no Vault e
   agenda a sync diária das 06:30 (BRT) via `pg_cron`.
2. Publique a Edge Function `open-finance` (`supabase/functions/open-finance`).
   Pelo painel (Edge Functions → Deploy → Via Editor) ou pela CLI:
   ```bash
   npx supabase functions deploy open-finance
   ```

Nenhum secret precisa ser cadastrado à mão: a função lê tudo do Vault
(`organizai_of_*`). Variáveis de ambiente com os nomes antigos
(`PLUGGY_CLIENT_ID` etc.) continuam funcionando e têm prioridade.

### 2. MeuPluggy (seus bancos)
1. Crie a conta em <https://meu.pluggy.ai>.
2. Conecte lá cada banco/cartão. A autorização acontece no app do próprio banco.

### 3. Pluggy (a "app" do OrganizAI)
1. Crie a conta em <https://dashboard.pluggy.ai> e uma **Application**.
2. Em **Connectors**, habilite **MeuPluggy**.
3. Em **Connect / Allowed origins**, adicione o endereço do app
   (ex.: `https://SEU_USUARIO.github.io` e `http://localhost:5173`).
4. Copie o **Client ID** e o **Client Secret** (o secret expira em 180 dias).

### 4. No app
**Despesas → Conectar banco.** Na primeira vez o app pede o Client ID e o Client
Secret, valida na Pluggy e guarda no Vault (o navegador nunca mais vê). Depois
abre o widget: **MeuPluggy → login → escolha o banco.** Repita para cada banco.
A primeira importação puxa até 12 meses.

### Atualização dos dados
- **Cron diário** (06:30 BRT) e botão **Sincronizar**: sempre funcionam.
- **Webhook da Pluggy** (atualização na hora): só chega se a opção
  "Verify JWT with legacy secret" da função estiver **desligada** (Edge Functions
  → open-finance → Settings), porque a Pluggy não manda JWT. A função valida
  por conta própria o JWT do usuário, o token do webhook e o segredo do cron,
  então desligar é seguro; fica ligado por padrão.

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
- `supabase/migration_v17_open_finance.sql`: tabelas, RLS, upsert, Vault, cron
- `supabase/migration_v18_spend_control.sql`: Controle de Gastos + faturas (`card_bills`)
- `supabase/functions/open-finance/index.ts`: token, sync, webhook, cron
- `supabase/functions/open-finance/mapping.ts`: Pluggy → transação (testes em `mapping_test.ts`, rode com `deno test`)
- `src/components/finance/bank-connections.tsx`: UI de contas conectadas
- `src/hooks/use-open-finance.ts`, `src/lib/open-finance.ts`
