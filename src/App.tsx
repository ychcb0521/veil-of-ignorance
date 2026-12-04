import { retryableRoute } from './lib/retryableRoute';
import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useSimStateHydration } from "@/hooks/useSimStateHydration";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { TradingProvider } from "@/contexts/TradingContext";
import { ArchiveCampaignTemplates, FishQualityProvider } from "@/contexts/FishQualityContext";
import { RouteLoadBoundary } from './components/RouteLoadBoundary';
import { loadRouteModule } from './lib/loadRouteModule';
const Index = retryableRoute(() => loadRouteModule(() => import('./pages/Index.tsx'), 'Index'));
const MiningLibrary = retryableRoute(() => import('./components/FishMiningLibrary').then(module => ({default:module.StandaloneMiningLibrary})));
const AuthPage = retryableRoute(() => import('./pages/AuthPage.tsx'));
const OnboardingPage = retryableRoute(() => import('./pages/OnboardingPage.tsx'));
const JournalTagsPage = retryableRoute(() => import('./pages/JournalTagsPage.tsx'));
const JournalListPage = retryableRoute(() => import('./pages/JournalListPage.tsx'));
const JournalPlaybackPage = retryableRoute(() => import('./pages/JournalPlaybackPage.tsx'));
const JournalInsightsPage = retryableRoute(() => import('./pages/JournalInsightsPage.tsx'));
const JournalRulesPage = retryableRoute(() => import('./pages/JournalRulesPage.tsx'));
const JournalDeepDigPage = retryableRoute(() => import('./pages/JournalDeepDigPage.tsx'));
// Keep the campaign list available once the workspace has loaded, even if the edge challenges later requests.
import JournalCampaignsPage from './pages/JournalCampaignsPage';
const JournalCampaignDetailPage = retryableRoute(() => loadRouteModule(() => import('./pages/JournalCampaignDetailPage.tsx'), 'JournalCampaignDetailPage'));
const ArchivedCampaignPage = retryableRoute(() => import('./pages/JournalCampaignDetailPage').then(module => ({default: module.ArchivedCampaignDetailPage})));
const JournalCampaignClassifyPage = retryableRoute(() => import('./pages/JournalCampaignClassifyPage.tsx'));
const JournalEmotionDiaryPage = retryableRoute(() => import('./pages/JournalEmotionDiaryPage.tsx'));
const CognitiveAssetsPage = retryableRoute(() => import('./pages/CognitiveAssetsPage.tsx'));
const ExecutionAssetsPage = retryableRoute(() => import('./pages/ExecutionAssetsPage.tsx'));
const GuidePage = retryableRoute(() => import('./pages/GuidePage.tsx'));
import NotFound from "./pages/NotFound.tsx";
const OAuthConsent = retryableRoute(() => import('./pages/OAuthConsent.tsx'));
import { MandatoryRuleQueueRoot } from "./components/journal/MandatoryRuleQueueRoot.tsx";
import { AuthBootRecoveryScreen } from "./components/AuthBootRecoveryScreen.tsx";
import { NewVersionNotice } from "./components/NewVersionNotice.tsx";

const queryClient = new QueryClient();

function AppRoutes() {
  const location = useLocation();
  const { user, profile, loading, bootIssue } = useAuth();
  const libraryOnly = location.pathname === '/mining-library';
  const archiveRoute = /^\/journal\/campaigns\/fish-sell-monitor-[^/]+\/?$/.test(location.pathname);
  // Keep an existing trading tab running across navigation. Only a directly opened
  // archive tab can start in reader mode, until it navigates into the workspace.
  const [readerTab, setReaderTab] = useState(archiveRoute);
  useEffect(() => { if (!archiveRoute) setReaderTab(false); }, [archiveRoute]);
  const archiveOnly = readerTab && archiveRoute;
  const simStateReady = useSimStateHydration(libraryOnly || archiveOnly ? undefined : user?.id);

  if (loading) {
    // 登录态恢复不出来时不再只转圈：摆出原因、出路与现场读数。
    if (bootIssue) return <AuthBootRecoveryScreen issue={bootIssue} />;
    return (
      <div className="h-screen flex items-center justify-center" style={{ background: '#0B0E11' }}>
        <div className="text-center space-y-3">
          <div className="text-3xl animate-pulse">⚡</div>
          <p className="text-sm text-muted-foreground font-mono">加载中...</p>
        </div>
      </div>
    );
  }

  const isConsentRoute =
    typeof window !== 'undefined' && window.location.pathname === '/.lovable/oauth/consent';

  // Not authenticated or email not confirmed → auth page (URL is preserved,
  // so after sign-in the consent route below matches automatically).
  if (!user || !user.email_confirmed_at) {
    return (
      <RouteLoadBoundary key={location.pathname}><Routes>
        <Route path="*" element={<AuthPage />} />
      </Routes></RouteLoadBoundary>
    );
  }

  // OAuth consent must be reachable even before onboarding — it belongs to
  // the auth surface, not the app shell.
  if (isConsentRoute) {
    return (
      <RouteLoadBoundary key={location.pathname}><Routes>
        <Route path="/.lovable/oauth/consent" element={<OAuthConsent />} />
      </Routes></RouteLoadBoundary>
    );
  }

  // Authenticated but not initialized → onboarding
  if (profile && !profile.is_initialized) {
    return (
      <RouteLoadBoundary key={location.pathname}><Routes>
        <Route path="*" element={<OnboardingPage />} />
      </Routes></RouteLoadBoundary>
    );
  }

  // The account library can open in a second tab without mounting a second trading engine.
  if (libraryOnly) return <RouteLoadBoundary><MiningLibrary key={user.id} account={user.id} /></RouteLoadBoundary>;

  if (archiveOnly) return <RouteLoadBoundary key={user.id}><ArchiveCampaignTemplates owner={user.id}><Routes>
    <Route path="/journal/campaigns/:id" element={<ArchivedCampaignPage />} />
  </Routes></ArchiveCampaignTemplates></RouteLoadBoundary>;

  // 云端引擎状态尚未水化完成 → 与 auth 同款加载屏。
  // 常驻浏览器几乎瞬时（本地已有数据，比较后放行）；新浏览器等一次全量拉取。
  if (!simStateReady) {
    return (
      <div className="h-screen flex items-center justify-center" style={{ background: '#0B0E11' }}>
        <div className="text-center space-y-3">
          <div className="text-3xl animate-pulse">⚡</div>
          <p className="text-sm text-muted-foreground font-mono">同步账号数据...</p>
        </div>
      </div>
    );
  }

  // Fully initialized → main app
  return (
    <TradingProvider>
      <FishQualityProvider key={user.id} owner={user.id}>
      <MandatoryRuleQueueRoot />
      <RouteLoadBoundary key={location.pathname}><Routes>
        <Route path="/" element={<Index />} />
        <Route path="/journal" element={<JournalListPage />} />
        <Route path="/journal/tags" element={<JournalTagsPage />} />
        <Route path="/journal/rules" element={<JournalRulesPage />} />
        <Route path="/journal/deep-dig" element={<JournalDeepDigPage />} />
        <Route path="/journal/deep-dig/:feature" element={<JournalDeepDigPage />} />
        {/* 【用户要求】Deep RSA 改名 Deep dig：旧网址与书签跳到新页 */}
        <Route path="/journal/deep-rsa" element={<Navigate to="/journal/deep-dig" replace />} />
        <Route path="/journal/insights" element={<JournalInsightsPage />} />
        <Route path="/journal/emotion-diary" element={<JournalEmotionDiaryPage />} />
        <Route path="/journal/campaigns" element={<JournalCampaignsPage />} />
        <Route path="/journal/campaigns/classify" element={<JournalCampaignClassifyPage />} />
        <Route path="/journal/campaigns/:id" element={<JournalCampaignDetailPage />} />
        <Route path="/journal/:id" element={<JournalPlaybackPage />} />
        <Route path="/execution-assets" element={<ExecutionAssetsPage />} />
        <Route path="/cognitive-assets" element={<CognitiveAssetsPage />} />
        <Route path="/guide" element={<GuidePage />} />
        <Route path="*" element={<NotFound />} />
      </Routes></RouteLoadBoundary>
      </FishQualityProvider>
    </TradingProvider>
  );
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <NewVersionNotice />
        <AuthProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </AuthProvider>
      </TooltipProvider>
    </ThemeProvider>
  </QueryClientProvider>
);

export default App;
