import { useCallback } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { useCouple } from "@/hooks/use-couple";
import { categorizeDescription } from "@/lib/spend-control/import/categorize";
import { summarizeParsed, type ParsedLine } from "@/lib/spend-control/import/parse";
import type { BankAccount } from "@/types";

const CHUNK = 500;

/** Id de dedup por cartão: a mesma linha em outro cartão não colide. */
export function importExternalId(accountId: string, fingerprint: string): string {
  return `imp-${accountId.slice(0, 8)}-${fingerprint}`;
}

/**
 * Cartões manuais (fora do Open Finance) e importação de fatura por arquivo.
 * Tudo passa pelo RLS do cofre: só funciona com o PIN aberto.
 */
export function useInvoiceImport() {
  const { user } = useAuth();
  const { couple } = useCouple();

  const session = useCallback(() => {
    if (!user || !couple) throw new Error("Você precisa estar logado pra fazer isso.");
    return { userId: user.id, coupleId: couple.id };
  }, [user, couple]);

  const createManualCard = useCallback(
    async (input: { name: string; last4?: string | null }): Promise<BankAccount> => {
      const { coupleId } = session();
      const name = input.name.trim();
      if (!name) throw new Error("Dá um nome pro cartão (ex.: Brasilcard).");
      const last4 = (input.last4 ?? "").replace(/\D/g, "").slice(-4) || null;
      const { data, error } = await supabase
        .from("bank_accounts")
        .insert({
          couple_id: coupleId,
          connection_id: null,
          manual: true,
          external_id: `manual-${crypto.randomUUID()}`,
          type: "CREDIT",
          subtype: "CREDIT_CARD",
          name,
          number_last4: last4,
          currency_code: "BRL",
        })
        .select("*")
        .single();
      if (error) throw new Error(error.message);
      return data as BankAccount;
    },
    [session]
  );

  const deleteManualCard = useCallback(
    async (accountId: string, purge: boolean) => {
      session();
      if (purge) {
        const { error } = await supabase
          .from("transactions")
          .delete()
          .eq("bank_account_id", accountId)
          .eq("source", "import");
        if (error) throw new Error(error.message);
      }
      const { error } = await supabase.from("bank_accounts").delete().eq("id", accountId).eq("manual", true);
      if (error) throw new Error(error.message);
    },
    [session]
  );

  /** ids já importados nesse cartão (pra marcar duplicadas na prévia). */
  const existingIds = useCallback(async (accountId: string): Promise<Set<string>> => {
    const ids = new Set<string>();
    for (let from = 0; from < 20_000; from += 1000) {
      const { data, error } = await supabase
        .from("transactions")
        .select("external_id")
        .eq("bank_account_id", accountId)
        .eq("source", "import")
        .range(from, from + 999);
      if (error) throw new Error(error.message);
      for (const r of (data ?? []) as { external_id: string | null }[]) if (r.external_id) ids.add(r.external_id);
      if (!data || data.length < 1000) break;
    }
    return ids;
  }, []);

  /**
   * Grava as linhas escolhidas. Compra = despesa; estorno = entrada;
   * pagamento da fatura = fora dos totais (já sai da conta corrente).
   * Atualiza vencimento e valor da fatura no cartão.
   */
  const importLines = useCallback(
    async (account: BankAccount, lines: ParsedLine[], dueDate: string): Promise<{ inserted: number; batch: string }> => {
      const { userId, coupleId } = session();
      const already = await existingIds(account.id);
      const batch = crypto.randomUUID();
      const rows = lines
        .map((l) => ({ line: l, external_id: importExternalId(account.id, l.fingerprint) }))
        .filter((r) => !already.has(r.external_id))
        .map(({ line, external_id }) => ({
          user_id: userId,
          couple_id: coupleId,
          created_by: userId,
          source: "import",
          external_id,
          import_batch: batch,
          bank_account_id: account.id,
          amount: line.amount,
          type: line.kind === "expense" ? "expense" : "income",
          ignored: line.kind === "payment",
          category: line.kind === "payment" ? "Transferencias" : categorizeDescription(line.description),
          description: line.description,
          date: line.date,
          status: "posted",
          installment: line.installment,
          occurred_at: line.time ? `${line.date}T${line.time}:00-03:00` : null,
        }));

      for (let i = 0; i < rows.length; i += CHUNK) {
        const { error } = await supabase.from("transactions").insert(rows.slice(i, i + CHUNK));
        if (error) {
          // desfaz o que já entrou dessa leva
          await supabase.from("transactions").delete().eq("import_batch", batch);
          throw new Error(error.message);
        }
      }

      const total = summarizeParsed(lines).total;
      await supabase
        .from("bank_accounts")
        .update({ bill_due_date: dueDate, balance: Math.max(total, 0) })
        .eq("id", account.id);

      return { inserted: rows.length, batch };
    },
    [session, existingIds]
  );

  const deleteBatch = useCallback(
    async (batch: string) => {
      session();
      const { error } = await supabase.from("transactions").delete().eq("import_batch", batch);
      if (error) throw new Error(error.message);
    },
    [session]
  );

  return { createManualCard, deleteManualCard, existingIds, importLines, deleteBatch };
}
