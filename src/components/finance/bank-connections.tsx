import { useState } from "react";
import {
  Landmark,
  CreditCard,
  RefreshCw,
  Plus,
  MoreHorizontal,
  Link2,
  Unplug,
  Eye,
  EyeOff,
  AlertTriangle,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { formatDistanceToNow, parseISO, format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { useTheme } from "@/hooks/use-theme";
import {
  openFinance,
  openPluggyConnect,
  describeConnectionStatus,
  PLUGGY_NOT_CONFIGURED,
} from "@/lib/open-finance";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { btnPrimarySm, btnSecondarySm, btnPrimary, btnSecondary } from "@/lib/ui";
import { cn } from "@/lib/utils";
import type { BankAccount, BankConnection } from "@/types";

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

interface Props {
  connections: BankConnection[];
  accounts: BankAccount[];
  syncing: boolean;
  onSyncAll: () => Promise<unknown>;
  onChanged: () => Promise<unknown> | void;
  onToggleHidden: (id: string, hidden: boolean) => Promise<void>;
}

export function BankConnections({
  connections,
  accounts,
  syncing,
  onSyncAll,
  onChanged,
  onToggleHidden,
}: Props) {
  const { theme } = useTheme();
  const [connecting, setConnecting] = useState(false);
  const [disconnectTarget, setDisconnectTarget] = useState<BankConnection | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);

  const startConnect = async (updateItem?: string) => {
    setConnecting(true);
    try {
      const { accessToken } = await openFinance.connectToken(updateItem);
      await openPluggyConnect({
        connectToken: accessToken,
        updateItem,
        theme,
        onSuccess: async (itemId) => {
          const id = toast.loading("Importando contas e transações…");
          try {
            const { result } = await openFinance.registerItem(itemId);
            await onChanged();
            if (result?.error) {
              toast.error(`Conectado, mas a importação falhou: ${result.error}`, { id });
            } else {
              toast.success(
                `Banco conectado · ${result?.accounts ?? 0} conta(s), ${result?.fetched ?? 0} transações`,
                { id }
              );
            }
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Erro ao registrar conexão", { id });
          }
        },
        onError: (message, code, itemId) => {
          if (code === "CONNECT_EMBED_ORIGIN_NOT_ALLOWED") {
            toast.error("Domínio não autorizado no painel da Pluggy (Connect → allowed origins).");
            return;
          }
          if (itemId) {
            // Item criado mas pendente (ex.: falta autorizar no app do banco):
            // registra mesmo assim; a sync diária termina de trazer os dados.
            void openFinance
              .registerItem(itemId)
              .then(() => onChanged())
              .then(() => toast.message("Conexão criada. Se o banco pediu autorização no app, conclua lá e toque em Sincronizar."))
              .catch((err) => toast.error(err instanceof Error ? err.message : "Erro ao registrar conexão"));
            return;
          }
          if (message) toast.error(message);
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (message === PLUGGY_NOT_CONFIGURED) {
        setSetupOpen(true);
      } else {
        toast.error(message || "Não foi possível abrir o Pluggy Connect");
      }
    } finally {
      setConnecting(false);
    }
  };

  const setupDialog = (
    <PluggySetupDialog
      open={setupOpen}
      onOpenChange={setSetupOpen}
      onConfigured={() => {
        setSetupOpen(false);
        void startConnect();
      }}
    />
  );

  const handleSync = async () => {
    const id = toast.loading("Sincronizando com o banco…");
    try {
      const results = (await onSyncAll()) as { fetched: number; changed: number; error?: string }[];
      await onChanged();
      const failed = results.filter((r) => r.error);
      if (failed.length > 0) {
        toast.error(`Falha em ${failed.length} conexão(ões): ${failed[0]?.error ?? ""}`, { id });
      } else {
        const changed = results.reduce((s, r) => s + r.changed, 0);
        toast.success(
          changed > 0 ? `${changed} transação(ões) nova(s) ou atualizada(s)` : "Tudo em dia",
          { id }
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao sincronizar", { id });
    }
  };

  const lastSync = connections
    .map((c) => c.last_synced_at)
    .filter((d): d is string => !!d)
    .sort()
    .at(-1);

  if (connections.length === 0) {
    return (
      <div className="relative mt-6 overflow-hidden rounded-2xl border border-border bg-card p-5">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Landmark className="h-5 w-5" strokeWidth={2} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold">Conecte seu banco e cartão</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Via Open Finance (MeuPluggy): os gastos entram sozinhos e já categorizados.
              Acesso só de leitura — ninguém consegue mover dinheiro por aqui.
            </p>
          </div>
          <button
            onClick={() => startConnect()}
            disabled={connecting}
            className={cn(btnPrimary, "shrink-0")}
          >
            <Plus className="h-4 w-4" />
            {connecting ? "Abrindo…" : "Conectar banco"}
          </button>
        </div>
        {setupDialog}
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-3">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            Contas conectadas
          </p>
          {lastSync && (
            <p className="mt-0.5 text-[11px] text-muted-foreground/70">
              Atualizado {formatDistanceToNow(parseISO(lastSync), { locale: ptBR, addSuffix: true })}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button onClick={handleSync} disabled={syncing} className={btnSecondarySm}>
            <RefreshCw className={cn("h-3.5 w-3.5", syncing && "animate-spin")} />
            <span className="hidden sm:inline">{syncing ? "Sincronizando" : "Sincronizar"}</span>
          </button>
          <button onClick={() => startConnect()} disabled={connecting} className={btnPrimarySm}>
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Banco</span>
          </button>
        </div>
      </div>

      {connections.map((conn) => {
        const connAccounts = accounts.filter((a) => a.connection_id === conn.id);
        const st = describeConnectionStatus(conn.status, conn.execution_status);
        const needsReconnect =
          conn.status === "LOGIN_ERROR" ||
          conn.execution_status === "USER_AUTHORIZATION_REVOKED" ||
          conn.status === "DELETED";
        const consentSoon =
          conn.consent_expires_at &&
          new Date(conn.consent_expires_at).getTime() - Date.now() < 15 * 24 * 60 * 60 * 1000;

        return (
          <div key={conn.id} className="rounded-2xl border border-border bg-card p-4">
            <div className="flex items-center gap-3">
              <ConnectorLogo conn={conn} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-semibold">{conn.connector_name}</p>
                <p
                  className={cn(
                    "text-[11px]",
                    st.tone === "ok" && "text-emerald-500",
                    st.tone === "warn" && "text-amber-500",
                    st.tone === "error" && "text-rose-500"
                  )}
                >
                  {conn.sync_status === "syncing" ? "Importando…" : st.label}
                </p>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label="Opções da conexão"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => startConnect(conn.item_id)}>
                    <Link2 className="h-4 w-4" /> Reconectar / renovar consentimento
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => setDisconnectTarget(conn)}
                    className="text-rose-500 focus:text-rose-500"
                  >
                    <Unplug className="h-4 w-4" /> Desconectar
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {(needsReconnect || conn.sync_status === "error" || consentSoon) && (
              <div className="mt-3 flex items-start gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-[12px] text-amber-600 dark:text-amber-400">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  {needsReconnect
                    ? "O banco pediu uma nova autorização."
                    : consentSoon && conn.consent_expires_at
                      ? `Consentimento expira em ${format(parseISO(conn.consent_expires_at), "dd/MM")}.`
                      : (conn.last_error ?? "Última sincronização falhou.")}
                  {(needsReconnect || consentSoon) && (
                    <button
                      onClick={() => startConnect(conn.item_id)}
                      className="ml-1 font-semibold underline underline-offset-2"
                    >
                      Renovar agora
                    </button>
                  )}
                </div>
              </div>
            )}

            {connAccounts.length > 0 && (
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {connAccounts.map((acc) => (
                  <AccountTile key={acc.id} account={acc} onToggleHidden={onToggleHidden} />
                ))}
              </div>
            )}
          </div>
        );
      })}

      <p className="flex items-center gap-1.5 px-1 text-[11px] text-muted-foreground/70">
        <ShieldCheck className="h-3.5 w-3.5" />
        Open Finance regulado pelo Banco Central · acesso somente leitura
      </p>

      {setupDialog}
      <DisconnectDialog
        connection={disconnectTarget}
        onClose={() => setDisconnectTarget(null)}
        onDone={onChanged}
      />
    </div>
  );
}

function PluggySetupDialog({
  open,
  onOpenChange,
  onConfigured,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfigured: () => void;
}) {
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await openFinance.configure(clientId.trim(), clientSecret.trim());
      setClientId("");
      setClientSecret("");
      toast.success("Pluggy configurada");
      onConfigured();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível salvar");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Ligar o Open Finance</DialogTitle>
          <DialogDescription>
            Só na primeira vez. As chaves ficam criptografadas no servidor e nunca voltam pro
            navegador.
          </DialogDescription>
        </DialogHeader>
        <ol className="space-y-2.5 text-[13px] text-muted-foreground">
          <li>
            <span className="font-semibold text-foreground">1.</span> Crie sua conta em{" "}
            <a
              href="https://meu.pluggy.ai"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-primary underline underline-offset-2"
            >
              meu.pluggy.ai
            </a>{" "}
            e conecte lá seus bancos e cartões (a autorização é no app do banco).
          </li>
          <li>
            <span className="font-semibold text-foreground">2.</span> Em{" "}
            <a
              href="https://dashboard.pluggy.ai"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-primary underline underline-offset-2"
            >
              dashboard.pluggy.ai
            </a>
            , crie uma aplicação, habilite o conector <strong>MeuPluggy</strong> e libere este
            endereço em “Allowed origins”:{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-[11px] text-foreground">
              {window.location.origin}
            </code>
          </li>
          <li>
            <span className="font-semibold text-foreground">3.</span> Cole aqui o Client ID e o
            Client Secret da aplicação.
          </li>
        </ol>
        <div className="space-y-3 pt-1">
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="pluggy-client-id">
              Client ID
            </Label>
            <Input
              id="pluggy-client-id"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="pluggy-client-secret">
              Client Secret
            </Label>
            <Input
              id="pluggy-client-secret"
              type="password"
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <button
            onClick={save}
            disabled={busy || !clientId.trim() || !clientSecret.trim()}
            className={cn(btnPrimary, "w-full")}
          >
            {busy ? "Validando na Pluggy…" : "Salvar e conectar banco"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ConnectorLogo({ conn }: { conn: BankConnection }) {
  const [broken, setBroken] = useState(false);
  if (conn.connector_image_url && !broken) {
    return (
      <img
        src={conn.connector_image_url}
        alt=""
        onError={() => setBroken(true)}
        className="h-10 w-10 shrink-0 rounded-xl border border-border bg-white object-contain p-1"
      />
    );
  }
  return (
    <div
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white"
      style={{ backgroundColor: conn.connector_color ? `#${conn.connector_color.replace("#", "")}` : "var(--primary)" }}
    >
      <Landmark className="h-4.5 w-4.5" />
    </div>
  );
}

function AccountTile({
  account,
  onToggleHidden,
}: {
  account: BankAccount;
  onToggleHidden: (id: string, hidden: boolean) => Promise<void>;
}) {
  const isCard = account.type === "CREDIT";
  const balance = Number(account.balance ?? 0);
  const limit = account.credit_limit != null ? Number(account.credit_limit) : null;
  const used = isCard && limit ? Math.min(Math.max(balance / limit, 0), 1) : null;

  return (
    <div
      className={cn(
        "rounded-xl border border-border/70 bg-muted/30 p-3 transition-opacity",
        account.hidden && "opacity-50"
      )}
    >
      <div className="flex items-center gap-2">
        {isCard ? (
          <CreditCard className="h-3.5 w-3.5 text-muted-foreground" />
        ) : (
          <Landmark className="h-3.5 w-3.5 text-muted-foreground" />
        )}
        <p className="min-w-0 flex-1 truncate text-[12px] font-medium text-muted-foreground">
          {account.name}
          {account.number_last4 && <span className="text-muted-foreground/60"> ··{account.number_last4}</span>}
        </p>
        <button
          onClick={() =>
            onToggleHidden(account.id, !account.hidden).catch((e) =>
              toast.error(e instanceof Error ? e.message : "Erro")
            )
          }
          aria-label={account.hidden ? "Mostrar nos totais" : "Esconder dos totais"}
          title={account.hidden ? "Mostrar nos totais" : "Esconder dos totais"}
          className="flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground/60 hover:bg-muted hover:text-foreground"
        >
          {account.hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
      </div>
      <p className="mt-1.5 text-[17px] font-semibold tabular tracking-tight">
        {formatCurrency(balance)}
      </p>
      <p className="text-[11px] text-muted-foreground">
        {isCard
          ? [
              "Fatura atual",
              account.bill_due_date && `vence ${format(parseISO(account.bill_due_date), "dd/MM")}`,
            ]
              .filter(Boolean)
              .join(" · ")
          : "Saldo disponível"}
      </p>
      {used !== null && limit !== null && (
        <div className="mt-2">
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className={cn(
                "h-full rounded-full",
                used > 0.8 ? "bg-rose-500" : used > 0.5 ? "bg-amber-500" : "bg-emerald-500"
              )}
              style={{ width: `${used * 100}%` }}
            />
          </div>
          <p className="mt-1 text-[10px] text-muted-foreground/80 tabular">
            {account.available_credit_limit != null
              ? `${formatCurrency(Number(account.available_credit_limit))} livres de ${formatCurrency(limit)}`
              : `Limite ${formatCurrency(limit)}`}
          </p>
        </div>
      )}
    </div>
  );
}

function DisconnectDialog({
  connection,
  onClose,
  onDone,
}: {
  connection: BankConnection | null;
  onClose: () => void;
  onDone: () => Promise<unknown> | void;
}) {
  const [purge, setPurge] = useState(false);
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    if (!connection) return;
    setBusy(true);
    try {
      await openFinance.disconnect(connection.id, purge);
      await onDone();
      toast.success(`${connection.connector_name} desconectado`);
      onClose();
      setPurge(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao desconectar");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!connection} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Desconectar {connection?.connector_name}?</DialogTitle>
          <DialogDescription>
            O consentimento é revogado na Pluggy e o app para de importar transações deste banco.
          </DialogDescription>
        </DialogHeader>
        <label className="mt-2 flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3 text-sm">
          <input
            type="checkbox"
            checked={purge}
            onChange={(e) => setPurge(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[var(--primary)]"
          />
          <span>
            <span className="font-medium">Apagar também as transações importadas</span>
            <span className="block text-xs text-muted-foreground">
              Se deixar desmarcado, o histórico continua no app.
            </span>
          </span>
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className={btnSecondary} disabled={busy}>
            Cancelar
          </button>
          <button
            onClick={confirm}
            disabled={busy}
            className={cn(btnPrimary, "bg-rose-500 text-white")}
          >
            {busy ? "Desconectando…" : "Desconectar"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
