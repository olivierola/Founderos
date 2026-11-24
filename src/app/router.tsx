import { createBrowserRouter, Navigate, useParams } from "react-router-dom";
import { AppShell } from "@/components/layout/AppShell";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { AiHqDashboard } from "@/features/dashboard/AiHqDashboard";
import { CompanyContextPage } from "@/features/company/CompanyContextPage";
import { CompanyObjectivesPage } from "@/features/company/CompanyObjectivesPage";
import { CompanyGraphPage } from "@/features/company/CompanyGraphPage";
import { CompanyRoiPage } from "@/features/company/CompanyRoiPage";
import { ProtectedRoute } from "./ProtectedRoute";
import { PlaneLanding } from "./PlaneLanding";
import { LoginPage } from "@/features/auth/Login";
import { SignupPage } from "@/features/auth/Signup";
import { OnboardingPage as AuthOnboardingPage } from "@/features/auth/Onboarding";
import { WelcomeJourneyPage } from "@/features/journey/WelcomeJourney";
import { StaffUsersPage } from "@/features/journey/StaffUsers";
import { AcceptInvitePage } from "@/features/auth/AcceptInvite";
import { OrganisationsPage } from "@/features/orgs/Organisations";
import { ProjectsPage } from "@/features/orgs/Projects";

// Overview (merged into Admin panel — kept tabs only)

import { PublicAgentRedirect } from "@/features/agent-rag/PublicAgentRedirect";
// The "Agentic Onboarding" module was removed — onboarding is now a public
// agent with a conditional Onboarding tab in the RAG builder. Old /onboarding/*
// deep links redirect to the public agents list (see the app children below).
import { SkillsLibraryPage } from "@/features/internal-agents/InternalAgentDetail";
import { InternalAgentRedirect } from "@/features/internal-agents/AgentRouteRedirects";
import { SkillEditorPage } from "@/features/internal-agents/SkillEditor";
import { SkillRecorderPage } from "@/features/internal-agents/SkillRecorder";
import { TrainingPage } from "@/features/training/TrainingPage";
import { McpServersPage, McpOAuthCallbackPage } from "@/features/internal-agents/McpServers";
import { ConnectorOAuthCallbackPage } from "@/features/custom-connectors/OAuthCallback";
import { CompanionEntry, CompanionPage } from "@/features/companion/CompanionPage";
import { RepositoriesPage } from "@/features/ops/Repositories";
import { RepoDetailPage } from "@/features/ops/RepoDetail";

// CRM
// Support module deleted (2026-07-17) — only the public help-center portal
// survives; tickets live on as CRM records.
import { HelpCenterPage } from "@/features/support/HelpCenter";
import { PublicAgentStatsPage } from "@/features/agent-rag/PublicAgentStats";

// Agent artifacts — the Office (Bureautique) module was deleted (2026-08-10):
// agents produce documents/spreadsheets/presentations themselves via
// create_artifact, so only the EDITORS survive, as the surface a human opens
// an artifact in (from a room's Artifacts tab or a CRM record). They are
// lazy-loaded — the Plate document editor pulls a large dependency graph
// (media, tables, AI…), so we keep it out of the initial bundle.
import { Suspense, lazy } from "react";
import { Skeleton } from "@/components/ui/skeleton";
const DocumentEditorPage = lazy(() =>
  import("@/features/artifacts/DocumentEditor").then((m) => ({ default: m.DocumentEditorPage })));
const SpreadsheetEditorPage = lazy(() =>
  import("@/features/artifacts/SpreadsheetEditor").then((m) => ({ default: m.SpreadsheetEditorPage })));
const PresentationEditorPage = lazy(() =>
  import("@/features/artifacts/PresentationEditor").then((m) => ({ default: m.PresentationEditorPage })));

function ArtifactEditorFallback() {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
        <Skeleton className="h-8 w-8 rounded-lg" />
        <Skeleton className="h-6 w-40" />
        <div className="ml-auto flex gap-2"><Skeleton className="h-8 w-16 rounded-full" /><Skeleton className="h-8 w-16 rounded-full" /></div>
      </div>
      <div className="mx-auto w-full max-w-3xl space-y-4 p-8">
        <Skeleton className="h-9 w-2/3" />
        <div className="space-y-2.5 pt-2">
          <Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-11/12" /><Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-3/4" />
        </div>
      </div>
    </div>
  );
}

// Integrations — folded into the Admin dashboard's single "Connecteurs" tab,
// now backed by Composio (composio.dev). The in-house Catalog/ConnectorDialog/
// providers.ts path stays in the repo, untouched, simply unlinked from here.

// Settings pages — reused as tabs of the Admin dashboard.
import { SettingsWorkspacePage } from "@/features/settings/Workspace";
import { SettingsProjectsPage } from "@/features/settings/Extra";
import { MembersPage } from "@/features/settings/MembersPage";
import { SettingsRolesPage } from "@/features/settings/Roles";
import { SettingsBillingPage } from "@/features/settings/Billing";
import { SubscribeRedirectPage } from "@/features/settings/SubscribeRedirect";
import { SettingsSecurityPage } from "@/features/settings/Security2FA";
import { SsoSettingsPage } from "@/features/sso/SsoSettingsPage";
import { SsoSetupPage } from "@/features/sso/SsoSetup";
import { InstallationPage } from "@/features/installation/InstallationPage";
import { SetupPage } from "@/features/installation/SetupPage";
import { PrdApprovalsPage } from "@/features/prd-approvals/PrdApprovalsPage";

// Admin dashboard (single-sidebar) — new page(s) + the mapping of its tabs to
// the existing settings/integrations/governance page components.
import { AdminSubscriptionPage } from "@/features/admin/AdminExtras";
import { AdminUsagePage } from "@/features/admin/AdminUsage";
import { BillingSuccessPage } from "@/features/settings/BillingSuccess";
import { LEGACY_GOVERNANCE_REDIRECTS } from "@/lib/admin-navigation";

import { AIOPS_TO_AGENT, MODULES } from "@/lib/navigation";

// Governance
import { PentestScopePage } from "@/features/governance/PentestScope";
import { ServiceDashboardPage } from "@/features/service-dashboards/ServiceDashboardShell";
// Gouvernance IA (onglets gov-* de l'Administration)
import { GovGuardrailsPage } from "@/features/governance/aiops/Guardrails";
import { GovTypeSafePage } from "@/features/governance/aiops/TypeSafe";
import { GovContextIQPage } from "@/features/governance/aiops/ContextIQ";
import { GovAgentPilotPage } from "@/features/governance/aiops/AgentPilot";
import { GovPolicyGuardPage } from "@/features/governance/aiops/PolicyGuard";
import { GovSentinelFlowPage } from "@/features/governance/aiops/SentinelFlow";
import { GovAccessLogsPage } from "@/features/governance/aiops/AccessLogs";
import { GovPromptMonitoringPage } from "@/features/governance/aiops/PromptMonitoring";
import { GovCostsPage } from "@/features/governance/aiops/Costs";
import { GovOpsIncidentsPage } from "@/features/governance/aiops/OpsIncidents";
// Outils des agents : modèles et fiabilité
import { GovOpsModelsPage } from "@/features/governance/aiops/OpsModels";
import { HarnessHealthPage } from "@/features/governance/aiops/HarnessHealth";

// Marketing site
import { HomePage } from "@/features/marketing-site/HomePage";
import { IntegrationsPage } from "@/features/marketing-site/IntegrationsPage";
import { ChangelogPage } from "@/features/marketing-site/ChangelogPage";
import { DocsPage } from "@/features/marketing-site/DocsPage";
import { ContactPage } from "@/features/marketing-site/ContactPage";
// Toutes les pages marketing partagent le même chrome : LandingNav, PaperHero,
// LandingKit/PaperKit et LandingFooter. L'ancienne coque (MarketingShell) est partie
// avec les trois dernières pages qui la portaient.

import { PricingPage } from "@/features/marketing-site/PricingPage";
import { SolutionsPage } from "@/features/marketing-site/SolutionsPage";
import { SolutionPage } from "@/features/marketing-site/SolutionPage";
import { BlogPage } from "@/features/marketing-site/BlogPage";
import { BlogPostPage } from "@/features/marketing-site/BlogPostPage";
import { FaqPage } from "@/features/marketing-site/FaqPage";
import { ProductPage } from "@/features/marketing-site/ProductPage";
import { UseCasesPage } from "@/features/marketing-site/UseCasesPage";
import { AboutPage } from "@/features/marketing-site/AboutPage";

type PageEl = import("react").ReactElement;

const PAGES: Record<string, PageEl> = {
  // Vue d'ensemble de l'organisation (l'ancien AI HQ).
  "hq/dashboard": <AiHqDashboard />,

  // La couche Entreprise (0212 → 0215) : ce que l'entreprise EST, ce qu'elle
  // doit accomplir, sa carte, et ce que les agents lui rapportent. Le même
  // contexte alimente le prompt système de chaque agent.
  "company/context": <CompanyContextPage />,
  "company/objectives": <CompanyObjectivesPage />,
  "company/graph": <CompanyGraphPage />,
  "company/roi": <CompanyRoiPage />,

  // Ce que les agents de l'organisation partagent. Les agents eux-mêmes se
  // trouvent et se règlent dans leur espace (dashboard de service).
  "agent/skills": <SkillsLibraryPage />,
  // Les parcours qui apprennent un outil à un nouvel arrivant (0218).
  "agent/training": <TrainingPage />,
  "agent/mcp": <McpServersPage />,
  "agent/models": <GovOpsModelsPage />,
  "agent/reliability": <HarnessHealthPage />,

  // Le module Administration : /admin/<onglet>.
  "admin/organisation": <SettingsWorkspacePage />,
  "admin/access": <SettingsRolesPage />,
  "admin/members": <MembersPage />,
  "admin/workspaces": <SettingsProjectsPage />,
  "admin/repositories": <RepositoriesPage />,
  "admin/security": <SettingsSecurityPage />,
  "admin/sso": <SsoSettingsPage />,
  "admin/approbations-prd": <PrdApprovalsPage />,
  "admin/installation": <InstallationPage />,
  "admin/subscription": <AdminSubscriptionPage />,
  "admin/usage": <AdminUsagePage />,
  "admin/billing": <SettingsBillingPage />,
  "admin/gov-guardrails": <GovGuardrailsPage />,
  "admin/gov-typesafe": <GovTypeSafePage />,
  "admin/gov-contextiq": <GovContextIQPage />,
  "admin/gov-agentpilot": <GovAgentPilotPage />,
  "admin/gov-policyguard": <GovPolicyGuardPage />,
  "admin/gov-sentinelflow": <GovSentinelFlowPage />,
  "admin/gov-access": <GovAccessLogsPage />,
  "admin/gov-prompts": <GovPromptMonitoringPage />,
  "admin/gov-costs": <GovCostsPage />,
  "admin/gov-incidents": <GovOpsIncidentsPage />,
  "admin/gov-pentest-scope": <PentestScopePage />,
};

/**
 * Les modules gelés le 24/11/2026 (inutiles/front) : leurs anciennes adresses
 * ramènent à l'accueil au lieu de tomber sur une page blanche.
 */
const FROZEN_PREFIXES = [
  "devops", "test-runs", "vibe-code", "simulations", "finetuning", "repos/list", "crm",
  "agent/agents", "agent/ecosystem", "agent/tasks", "agent/internal-agents", "agent/connectors",
  "agent/collections", "agent/knowledge", "admin/gov-actions", "admin/gov-security",
];

/** Absolute redirect to /app/:ws/:proj/<to> (slug-based, robust). */
function AbsRedirect({ to }: { to: string }) {
  const { workspaceSlug, projectSlug } = useParams();
  return <Navigate to={`/app/${workspaceSlug}/${projectSlug}/${to}`} replace />;
}

function buildModuleRoutes() {
  return MODULES.flatMap((mod) => {
    // Every sub-item of every routed module has a page in PAGES — the diff is
    // enforced by the nav itself. A missing one is a wiring bug, not a "coming
    // soon", so it falls through to the catch-all instead of a placeholder.
    const subRoutes = mod.subItems.flatMap((sub) => {
      const element = PAGES[`${mod.slug}/${sub.slug}`];
      if (!element) return [];
      return [{ path: `${mod.slug}/${sub.slug}`, element: <ErrorBoundary>{element}</ErrorBoundary> }];
    });
    return [
      { path: mod.slug, element: <Navigate to={mod.subItems[0]!.slug} replace /> },
      ...subRoutes,
    ];
  });
}

export const router = createBrowserRouter([
  // Public marketing site
  { path: "/", element: <HomePage /> },
  { path: "/solutions", element: <SolutionsPage /> },
  { path: "/solutions/:slug", element: <SolutionPage /> },
  // Ancienne URL de la page Solutions — gardée vivante, les liens externes et
  // les anciennes signatures d'email pointent encore dessus.
  { path: "/features", element: <Navigate to="/solutions" replace /> },
  { path: "/product/:slug", element: <ProductPage /> },
  { path: "/use-cases", element: <UseCasesPage /> },
  { path: "/about", element: <AboutPage /> },
  { path: "/pricing", element: <PricingPage /> },
  { path: "/blog", element: <BlogPage /> },
  { path: "/blog/:slug", element: <BlogPostPage /> },
  { path: "/faq", element: <FaqPage /> },
  { path: "/integrations", element: <IntegrationsPage /> },
  { path: "/changelog", element: <ChangelogPage /> },
  { path: "/docs", element: <DocsPage /> },
  { path: "/contact", element: <ContactPage /> },
  // Public help center portal
  { path: "/help/:publicKey", element: <HelpCenterPage /> },
  // Public, opt-in stats of a public agent (aggregates only — migration 0253).
  { path: "/stats/:publicKey", element: <PublicAgentStatsPage /> },
  // Auth
  { path: "/login", element: <LoginPage /> },
  { path: "/signup", element: <SignupPage /> },
  { path: "/onboarding", element: <AuthOnboardingPage /> },
  // Le parcours d'arrivée d'une personne (0319) : profil, métier, attentes.
  { path: "/welcome", element: <WelcomeJourneyPage /> },
  // La vue de l'équipe plateforme sur ses utilisateurs (réservée à platform_staff).
  {
    path: "/staff/users",
    element: (
      <ProtectedRoute>
        <StaffUsersPage />
      </ProtectedRoute>
    ),
  },
  { path: "/accept-invite", element: <AcceptInvitePage /> },
  // Entrée en paiement depuis la grille publique. Volontairement hors
  // ProtectedRoute : la page doit voir le visiteur anonyme pour mémoriser
  // l'offre choisie avant de l'envoyer s'inscrire.
  { path: "/subscribe/:plan", element: <SubscribeRedirectPage /> },
  // Retour de Stripe Checkout : Stripe ne connaît que l'uuid du workspace, cette
  // page résout les slugs et renvoie vers l'onglet Facturation.
  {
    path: "/billing-success",
    element: (
      <ProtectedRoute>
        <BillingSuccessPage />
      </ProtectedRoute>
    ),
  },
  // Lien « Set up SSO » de la page de connexion : envoie un owner ou un admin
  // vers Administration → Authentification de son organisation.
  // Premier démarrage d'une installation (G5) : l'adresse donnée par l'installateur.
  {
    path: "/setup",
    element: (
      <ProtectedRoute>
        <SetupPage />
      </ProtectedRoute>
    ),
  },
  {
    path: "/sso-setup",
    element: (
      <ProtectedRoute>
        <SsoSetupPage />
      </ProtectedRoute>
    ),
  },
  {
    path: "/orgs",
    element: (
      <ProtectedRoute>
        <OrganisationsPage />
      </ProtectedRoute>
    ),
  },
  {
    path: "/orgs/:workspaceSlug/projects",
    element: (
      <ProtectedRoute>
        <ProjectsPage />
      </ProtectedRoute>
    ),
  },
  {
    // MCP OAuth redirect target (popup) — public so it renders without a login
    // bounce; it uses the shared session token to finish the exchange.
    path: "/mcp/callback",
    element: <ErrorBoundary><McpOAuthCallbackPage /></ErrorBoundary>,
  },
  {
    // Retour du SSO d'entreprise d'un outil interne (popup), même principe.
    path: "/connectors/callback",
    element: <ErrorBoundary><ConnectorOAuthCallbackPage /></ErrorBoundary>,
  },
  // The browser extension's side panel (browser-recorder/src/panel.html) frames
  // these two routes. /companion handles sign-in and picks the project; the
  // project route is the panel itself. Their framing exception lives in
  // vercel.json — every other route stays X-Frame-Options: DENY.
  { path: "/companion", element: <ErrorBoundary><CompanionEntry /></ErrorBoundary> },
  {
    path: "/companion/:workspaceSlug/:projectSlug",
    element: (
      <ProtectedRoute>
        <ErrorBoundary><CompanionPage /></ErrorBoundary>
      </ProtectedRoute>
    ),
  },
  // Service dashboards render OUTSIDE the AppShell chrome (no top navbar) — a
  // clean single-sidebar workspace. Top-level sibling so it bypasses AppShell.
  {
    // `:leaf` est le troisième niveau : la section d'un projet de suivi
    // (/projects/:projectId/issues). Optionnel, donc toutes les URLs à deux
    // segments continuent de résoudre exactement comme avant.
    path: "/app/:workspaceSlug/:projectSlug/service/:dashboardId/:tab?/:sub?/:leaf?",
    element: (
      <ProtectedRoute>
        <ServiceDashboardPage />
      </ProtectedRoute>
    ),
  },
  {
    path: "/app/:workspaceSlug/:projectSlug",
    element: (
      <ProtectedRoute>
        <AppShell />
      </ProtectedRoute>
    ),
    children: [
      // Landing = AI HQ. Redirect to the canonical hq route (not render inline)
      // so the module resolves to "hq" — primary sidebar highlights it and the
      // secondary sidebar hides.
      // Le module de travail (Plane) est la page d’arrivée : c’est là qu’on passe
      // la journée. Sans tableau de service, PlaneLanding retombe sur hq.
      { index: true, element: <PlaneLanding /> },
      // Dépôts : la liste vit dans l'Administration, le détail reste ici.
      { path: "repos/repo/:repoId", element: <ErrorBoundary><RepoDetailPage /></ErrorBoundary> },
      // Les anciens onglets AI Ops qui ont survécu ont une nouvelle adresse.
      ...Object.entries(AIOPS_TO_AGENT).map(([from, to]) => ({ path: `aiops/${from}`, element: <AbsRedirect to={`agent/${to}`} /> })),
      { path: "aiops/*", element: <AbsRedirect to="" /> },
      ...FROZEN_PREFIXES.flatMap((p) => [
        { path: p, element: <AbsRedirect to="" /> },
        { path: `${p}/*`, element: <AbsRedirect to="" /> },
      ]),
      {
        // The public-agent builder became a page of the service dashboard that
        // owns the agent (0195) — this resolves the dashboard and bounces there.
        path: "agent/builder/:agentId/:tab?",
        element: (
          <ErrorBoundary>
            <PublicAgentRedirect />
          </ErrorBoundary>
        ),
      },
      {
        // Legacy deep links (…/chat, …/settings?s=tools) — the inner tab is
        // dropped, the service dashboard opens the agent on its own tabs.
        path: "agent/internal/:agentId/:tab?",
        element: (
          <ErrorBoundary>
            <InternalAgentRedirect />
          </ErrorBoundary>
        ),
      },
      {
        // Enregistrement d'une démonstration → skill (voir skill-recorder/).
        path: "agent/skills/record",
        element: (
          <ErrorBoundary>
            <SkillRecorderPage />
          </ErrorBoundary>
        ),
      },
      {
        path: "agent/skills/new",
        element: (
          <ErrorBoundary>
            <SkillEditorPage />
          </ErrorBoundary>
        ),
      },
      {
        path: "agent/skills/:skillId/edit",
        element: (
          <ErrorBoundary>
            <SkillEditorPage />
          </ErrorBoundary>
        ),
      },
      // Agent artifact editors (the Office module's only survivors).
      {
        path: "artifact/document/:docId",
        element: <ErrorBoundary><Suspense fallback={<ArtifactEditorFallback />}><DocumentEditorPage /></Suspense></ErrorBoundary>,
      },
      {
        path: "artifact/spreadsheet/:docId",
        element: <ErrorBoundary><Suspense fallback={<ArtifactEditorFallback />}><SpreadsheetEditorPage /></Suspense></ErrorBoundary>,
      },
      {
        path: "artifact/presentation/:docId",
        element: <ErrorBoundary><Suspense fallback={<ArtifactEditorFallback />}><PresentationEditorPage /></Suspense></ErrorBoundary>,
      },
      // L'ancien dashboard Admin est le module « admin » (routes générées plus
      // bas). Le module Gouvernance, qui en doublait une partie, redirige.
      { path: "governance", element: <AbsRedirect to="admin/gov-guardrails" /> },
      ...Object.entries(LEGACY_GOVERNANCE_REDIRECTS).map(([from, to]) => ({
        path: `governance/${from}`, element: <AbsRedirect to={to} />,
      })),
      ...buildModuleRoutes(),
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
]);
