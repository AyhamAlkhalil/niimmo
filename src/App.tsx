
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "@/hooks/useAuth";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { useRealtimeUpdates } from "@/hooks/useRealtimeUpdates";
import { useErledigtHinweise } from "@/hooks/useErledigtHinweise";
import { SchwebendeKnoepfe } from "@/components/dashboard/SchwebendeKnoepfe";
import { UebergabeWiederaufnahme } from "@/components/dashboard/handover/UebergabeWiederaufnahme";
import Index from "./pages/Index";
import Auth from "./pages/Auth";
import PasswortNeu from "./pages/PasswortNeu";
import OAuthZustimmung from "./pages/OAuthZustimmung";
import NotFound from "./pages/NotFound";

const queryClient = new QueryClient();

// Component that sets up real-time updates within the query client context
const RealtimeProvider = ({ children }: { children: React.ReactNode }) => {
  useRealtimeUpdates();
  useErledigtHinweise();
  return <>{children}</>;
};

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <AuthProvider>
        <RealtimeProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/auth" element={<Auth />} />
              <Route path="/passwort-neu" element={<PasswortNeu />} />
              {/* Zustimmung zum MCP-Zugang (OAuth-Server von Supabase Auth, 16.11.2026); prüft die Anmeldung selbst */}
              <Route path="/oauth/consent" element={<OAuthZustimmung />} />
              <Route path="/" element={
                <ProtectedRoute>
                  <Index />
                </ProtectedRoute>
              } />
              {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
              <Route path="*" element={<NotFound />} />
            </Routes>
            <SchwebendeKnoepfe />
            {/* Nach dem Neuladen zurück in eine offene Übergabe (30.11.2026) */}
            <UebergabeWiederaufnahme />
          </BrowserRouter>
        </RealtimeProvider>
      </AuthProvider>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
