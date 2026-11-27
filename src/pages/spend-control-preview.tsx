/**
 * DEV-ONLY: prévia do Controle de Gastos com dados de demonstração, sem login.
 * Só é registrada em App.tsx quando import.meta.env.DEV (lazy), então nem este
 * arquivo nem os fixtures entram no bundle de produção.
 */
import { useEffect, useState } from "react";
import { Moon, Palette, Sun } from "lucide-react";
import { SpendControlView } from "@/components/spend-control/view";
import { useDemoSpendControl } from "@/lib/spend-control/use-demo";
import { useTheme } from "@/hooks/use-theme";

const DEMO_TODAY = "2026-11-27";
/** null = accent padrão do app (coral). */
const HUES: ReadonlyArray<number | null> = [null, 350, 300, 265, 220, 180, 150, 95, 55];
const ACCENT_PROPS = ["--primary", "--primary-foreground", "--ring", "--chart-1"] as const;

export default function SpendControlPreviewPage() {
  const api = useDemoSpendControl(DEMO_TODAY);
  const { theme, toggleTheme } = useTheme();
  const [hueIdx, setHueIdx] = useState(0);
  const hue = HUES[hueIdx] ?? null;

  // Mesma receita do ThemeApplier (src/components/theme-applier.tsx).
  useEffect(() => {
    const root = document.documentElement;
    if (hue === null) {
      ACCENT_PROPS.forEach((p) => root.style.removeProperty(p));
      return;
    }
    const isDark = theme === "dark";
    const color = `oklch(${isDark ? 0.78 : 0.64} ${isDark ? 0.155 : 0.17} ${hue})`;
    root.style.setProperty("--primary", color);
    root.style.setProperty("--primary-foreground", `oklch(${isDark ? 0.145 : 0.995} 0 0)`);
    root.style.setProperty("--ring", `oklch(${isDark ? 0.78 : 0.64} ${isDark ? 0.155 : 0.17} ${hue} / 0.5)`);
    root.style.setProperty("--chart-1", color);
    return () => ACCENT_PROPS.forEach((p) => root.style.removeProperty(p));
  }, [hue, theme]);

  return (
    <div className="h-dvh overflow-y-auto overflow-x-hidden bg-background text-foreground">
      <div className="mx-auto w-full max-w-[1280px] px-4 pb-24 pt-6 sm:px-6 lg:px-8 lg:pt-8">
        <SpendControlView api={api} />
      </div>

      <div className="fixed bottom-4 right-4 z-50 flex items-center gap-1 rounded-full border border-border bg-card/90 p-1 shadow-xl backdrop-blur-md">
        <span className="pl-3 pr-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
          Demo
        </span>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Alternar tema claro/escuro"
          className="flex size-10 items-center justify-center rounded-full text-foreground/80 hover:bg-muted"
        >
          {theme === "dark" ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
        </button>
        <button
          type="button"
          onClick={() => setHueIdx((i) => (i + 1) % HUES.length)}
          aria-label="Trocar cor de destaque"
          className="flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-foreground/80 hover:bg-muted"
        >
          <Palette className="size-4 text-primary" aria-hidden />
          <span className="tabular-nums">{hue === null ? "padrão" : `${hue}°`}</span>
        </button>
      </div>
    </div>
  );
}
