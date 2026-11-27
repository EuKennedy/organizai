import { lazy, Suspense } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { useAuth } from "@/hooks/use-auth";
import { LoginPage } from "@/pages/login";
import { AppLayout } from "@/components/layout/app-layout";
import { MoviesPage } from "@/pages/movies";
import { SeriesPage } from "@/pages/series";
import { DatesPage } from "@/pages/dates";
import { MimosPage } from "@/pages/mimos";
import { WishlistPage } from "@/pages/wishlist";
import { BabyNamesPage } from "@/pages/baby-names";
import { GalleryPage } from "@/pages/gallery";
import { GalleryAlbumPage } from "@/pages/gallery-album";
import { LettersPage } from "@/pages/letters";
import { HomePage } from "@/pages/home";
import { SettingsPage } from "@/pages/settings";
import { SpendControlPage } from "@/pages/spend-control";
import { PrivateGate } from "@/components/private/private-gate";

// Prévia com dados de demonstração — só existe em desenvolvimento. O import
// dinâmico atrás de import.meta.env.DEV some do bundle de produção.
const SpendControlPreview = import.meta.env.DEV
  ? lazy(() => import("@/pages/spend-control-preview"))
  : null;

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="relative flex h-dvh items-center justify-center overflow-hidden bg-background">
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute left-1/2 top-1/2 h-[300px] w-[300px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/25 blur-3xl" />
        </div>
        <div className="relative flex flex-col items-center gap-4">
          <div className="h-9 w-9 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
          <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">
            Carregando
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      {SpendControlPreview && (
        <Route
          path="/__preview/controle"
          element={
            <Suspense fallback={null}>
              <SpendControlPreview />
            </Suspense>
          }
        />
      )}
      <Route
        path="/*"
        element={
          <ProtectedRoute>
            <AppLayout>
              <Routes>
                <Route path="/" element={<Navigate to="/home" replace />} />
                <Route path="/home" element={<HomePage />} />
                <Route
                  path="/controle"
                  element={
                    <PrivateGate>
                      <SpendControlPage />
                    </PrivateGate>
                  }
                />
                <Route path="/movies" element={<MoviesPage />} />
                <Route path="/series" element={<SeriesPage />} />
                <Route path="/dates" element={<DatesPage />} />
                <Route path="/mimos" element={<MimosPage />} />
                <Route path="/wishlist" element={<WishlistPage />} />
                <Route path="/baby-names" element={<BabyNamesPage />} />
                <Route path="/gallery" element={<GalleryPage />} />
                <Route path="/gallery/:id" element={<GalleryAlbumPage />} />
                <Route path="/letters" element={<LettersPage />} />
                <Route path="/expenses" element={<Navigate to="/controle?aba=cards" replace />} />
                <Route path="/goals" element={<Navigate to="/controle?aba=goals" replace />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/finance" element={<Navigate to="/controle" replace />} />
              </Routes>
            </AppLayout>
          </ProtectedRoute>
        }
      />
    </Routes>
  );
}
