import { Suspense, lazy } from "react";
import { createBrowserRouter, Navigate, useParams } from "react-router-dom";
import { AppShell } from "@/components/layout/AppShell";
import { ErrorBoundary } from "@/components/ErrorBoundary";
const AiHqDashboard = lazyPage(() => import("@/features/dashboard/AiHqDashboard"), "AiHqDashboard");
const CompanyContextPage = lazyPage(() => import("@/features/company/CompanyContextPage"), "CompanyContextPage");
const CompanyObjectivesPage = lazyPage(() => import("@/features/company/CompanyObjectivesPage"), "CompanyObjectivesPage");
const CompanyGraphPage = lazyPage(() => import("@/features/company/CompanyGraphPage"), "CompanyGraphPage");
const CompanyRoiPage = lazyPage(() => import("@/features/company/CompanyRoiPage"), "CompanyRoiPage");
import { ProtectedRoute } from "./ProtectedRoute";
import { PlaneLanding } from "./PlaneLanding";
const LoginPage = lazyPage(() => import("@/features/auth/Login"), "LoginPage");
const SignupPage = lazyPage(() => import("@/features/auth/Signup"), "SignupPage");
const AuthOnboardingPage = lazyPage(() => import("@/features/auth/Onboarding"), "OnboardingPage");
const WelcomeJourneyPage = lazyPage(() => import("@/features/journey/WelcomeJourney"), "WelcomeJourneyPage");
const StaffUsersPage = lazyPage(() => import("@/features/journey/StaffUsers"), "StaffUsersPage");
const AcceptInvitePage = lazyPage(() => import("@/features/auth/AcceptInvite"), "AcceptInvitePage");
const OrganisationsPage = lazyPage(() => import("@/features/orgs/Organisations"), "OrganisationsPage");
const ProjectsPage = lazyPage(() => import("@/features/orgs/Projects"), "ProjectsPage");
const ProjectGenesisPage = lazyPage(() => import("@/features/genesis/ProjectGenesis"), "ProjectGenesisPage");

// Overview (merged into Admin panel — kept tabs only)

const PublicAgentRedirect = lazyPage(() => import("@/features/agent-rag/PublicAgentRedirect"), "PublicAgentRedirect");
// The "Agentic Onboarding" module was removed — onboarding is now a public
// agent with a conditional Onboarding tab in the RAG builder. Old /onboarding/*
// deep links redirect to the public agents list (see the app children below).
const SkillsLibraryPage = lazyPage(() => import("@/features/internal-agents/InternalAgentDetail"), "SkillsLibraryPage");
const InternalAgentRedirect = lazyPage(() => import("@/features/internal-agents/AgentRouteRedirects"), "InternalAgentRedirect");
const SkillEditorPage = lazyPage(() => import("@/features/internal-agents/SkillEditor"), "SkillEditorPage");
const SkillRecorderPage = lazyPage(() => import("@/features/internal-agents/SkillRecorder"), "SkillRecorderPage");
const TrainingPage = lazyPage(() => import("@/features/training/TrainingPage"), "TrainingPage");
const McpServersPage = lazyPage(() => import("@/features/internal-agents/McpServers"), "McpServersPage");
const McpOAuthCallbackPage = lazyPage(() => import("@/features/internal-agents/McpServers"), "McpOAuthCallbackPage");
const ConnectorOAuthCallbackPage = lazyPage(() => import("@/features/custom-connectors/OAuthCallback"), "ConnectorOAuthCallbackPage");
const CompanionEntry = lazyPage(() => import("@/features/companion/CompanionPage"), "CompanionEntry");
const CompanionPage = lazyPage(() => import("@/features/companion/CompanionPage"), "CompanionPage");
const RepositoriesPage = lazyPage(() => import("@/features/ops/Repositories"), "RepositoriesPage");
const RepoDetailPage = lazyPage(() => import("@/features/ops/RepoDetail"), "RepoDetailPage");

// CRM
// Support module deleted (2026-07-17) — only the public help-center portal
// survives; tickets live on as CRM records.
const HelpCenterPage = lazyPage(() => import("@/features/support/HelpCenter"), "HelpCenterPage");
const PublicAgentStatsPage = lazyPage(() => import("@/features/agent-rag/PublicAgentStats"), "PublicAgentStatsPage");

// Agent artifacts — the Office (Bureautique) module was deleted (2026-08-10):
// agents produce documents/spreadsheets/presentations themselves via
// create_artifact, so only the EDITORS survive, as the surface a human opens
// an artifact in (from a room's Artifacts tab or a CRM record). They are
// lazy-loaded — the Plate document editor pulls a large dependency graph
// (media, tables, AI…), so we keep it out of the initial bundle.
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Les pages se chargent à la demande (refonte du 24/11/2026) : le site public,
 * la connexion et chaque page de l'application ont leur propre morceau, au lieu
 * d'un paquet unique de 14 Mo chargé par tout visiteur. Le Suspense est posé
 * dans AppShell (autour de la page, la coquille reste) et dans main.tsx.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lazyPage<M extends Record<string, any>>(load: () => Promise<M>, name: keyof M & string) {
  return lazy(() => load().then((m) => ({ default: m[name] as React.ComponentType })));
}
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
const SettingsWorkspacePage = lazyPage(() => import("@/features/settings/Workspace"), "SettingsWorkspacePage");
const SettingsProjectsPage = lazyPage(() => import("@/features/settings/Extra"), "SettingsProjectsPage");
const MembersPage = lazyPage(() => import("@/features/settings/MembersPage"), "MembersPage");
const SettingsRolesPage = lazyPage(() => import("@/features/settings/Roles"), "SettingsRolesPage");
const SettingsBillingPage = lazyPage(() => import("@/features/settings/Billing"), "SettingsBillingPage");
const SubscribeRedirectPage = lazyPage(() => import("@/features/settings/SubscribeRedirect"), "SubscribeRedirectPage");
const SettingsSecurityPage = lazyPage(() => import("@/features/settings/Security2FA"), "SettingsSecurityPage");
const SsoSettingsPage = lazyPage(() => import("@/features/sso/SsoSettingsPage"), "SsoSettingsPage");
const SsoSetupPage = lazyPage(() => import("@/features/sso/SsoSetup"), "SsoSetupPage");
const InstallationPage = lazyPage(() => import("@/features/installation/InstallationPage"), "InstallationPage");
const SetupPage = lazyPage(() => import("@/features/installation/SetupPage"), "SetupPage");
const PrdApprovalsPage = lazyPage(() => import("@/features/prd-approvals/PrdApprovalsPage"), "PrdApprovalsPage");

// Admin dashboard (single-sidebar) — new page(s) + the mapping of its tabs to
// the existing settings/integrations/governance page components.
const AdminSubscriptionPage = lazyPage(() => import("@/features/admin/AdminExtras"), "AdminSubscriptionPage");
const AdminUsagePage = lazyPage(() => import("@/features/admin/AdminUsage"), "AdminUsagePage");
const BillingSuccessPage = lazyPage(() => import("@/features/settings/BillingSuccess"), "BillingSuccessPage");
import { LEGACY_GOVERNANCE_REDIRECTS } from "@/lib/admin-navigation";

import { AIOPS_TO_AGENT, MODULES } from "@/lib/navigation";

// Governance
const PentestScopePage = lazyPage(() => import("@/features/governance/PentestScope"), "PentestScopePage");
const ServiceDashboardPage = lazyPage(() => import("@/features/service-dashboards/ServiceDashboardShell"), "ServiceDashboardPage");
// Cyberlogie (suite Cyber, 11/12/2026) : construire des logiciels avec les agents de Cyberpo.
const CyberlogiePage = lazyPage(() => import("@/features/cyberlogie/CyberlogiePage"), "CyberlogiePage");
// Cyberbuild (suite Cyber, 15/12/2026) : créer en tout genre (graphisme, plans, marketing, 3D) avec les mêmes agents.
const CyberbuildPage = lazyPage(() => import("@/features/cyberbuild/CyberbuildPage"), "CyberbuildPage");
// Gouvernance IA (onglets gov-* de l'Administration)
const GovGuardrailsPage = lazyPage(() => import("@/features/governance/aiops/Guardrails"), "GovGuardrailsPage");
const GovTypeSafePage = lazyPage(() => import("@/features/governance/aiops/TypeSafe"), "GovTypeSafePage");
const GovContextIQPage = lazyPage(() => import("@/features/governance/aiops/ContextIQ"), "GovContextIQPage");
const GovAgentPilotPage = lazyPage(() => import("@/features/governance/aiops/AgentPilot"), "GovAgentPilotPage");
const GovPolicyGuardPage = lazyPage(() => import("@/features/governance/aiops/PolicyGuard"), "GovPolicyGuardPage");
const GovSentinelFlowPage = lazyPage(() => import("@/features/governance/aiops/SentinelFlow"), "GovSentinelFlowPage");
const GovAccessLogsPage = lazyPage(() => import("@/features/governance/aiops/AccessLogs"), "GovAccessLogsPage");
const GovPromptMonitoringPage = lazyPage(() => import("@/features/governance/aiops/PromptMonitoring"), "GovPromptMonitoringPage");
const GovCostsPage = lazyPage(() => import("@/features/governance/aiops/Costs"), "GovCostsPage");
const GovOpsIncidentsPage = lazyPage(() => import("@/features/governance/aiops/OpsIncidents"), "GovOpsIncidentsPage");
// Outils des agents : modèles et fiabilité
const GovOpsModelsPage = lazyPage(() => import("@/features/governance/aiops/OpsModels"), "GovOpsModelsPage");
const HarnessHealthPage = lazyPage(() => import("@/features/governance/aiops/HarnessHealth"), "HarnessHealthPage");

// Marketing site
const LandingPage = lazyPage(() => import("@/features/marketing-site/LandingPage"), "LandingPage");
const IntegrationsPage = lazyPage(() => import("@/features/marketing-site/IntegrationsPage"), "IntegrationsPage");
const ChangelogPage = lazyPage(() => import("@/features/marketing-site/ChangelogPage"), "ChangelogPage");
const DocsPage = lazyPage(() => import("@/features/marketing-site/DocsPage"), "DocsPage");
const ContactPage = lazyPage(() => import("@/features/marketing-site/ContactPage"), "ContactPage");
// Toutes les pages marketing partagent le même chrome : LandingNav, PaperHero,
// LandingKit/PaperKit et LandingFooter. L'ancienne coque (MarketingShell) est partie
// avec les trois dernières pages qui la portaient.

const PricingPage = lazyPage(() => import("@/features/marketing-site/PricingPage"), "PricingPage");
const SolutionsPage = lazyPage(() => import("@/features/marketing-site/SolutionsPage"), "SolutionsPage");
const SolutionPage = lazyPage(() => import("@/features/marketing-site/SolutionPage"), "SolutionPage");
const BlogPage = lazyPage(() => import("@/features/marketing-site/BlogPage"), "BlogPage");
const BlogPostPage = lazyPage(() => import("@/features/marketing-site/BlogPostPage"), "BlogPostPage");
const FaqPage = lazyPage(() => import("@/features/marketing-site/FaqPage"), "FaqPage");
const ProductPage = lazyPage(() => import("@/features/marketing-site/ProductPage"), "ProductPage");
const UseCasesPage = lazyPage(() => import("@/features/marketing-site/UseCasesPage"), "UseCasesPage");
const AgentsPage = lazyPage(() => import("@/features/marketing-site/AgentsPage"), "AgentsPage");
const AboutPage = lazyPage(() => import("@/features/marketing-site/AboutPage"), "AboutPage");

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
 * Les modules gelés le 24/11/2026 (leur code est dans l'historique git) :
 * leurs anciennes adresses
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
  { path: "/", element: <LandingPage /> },
  { path: "/solutions", element: <SolutionsPage /> },
  { path: "/solutions/:slug", element: <SolutionPage /> },
  // Ancienne URL de la page Solutions — gardée vivante, les liens externes et
  // les anciennes signatures d'email pointent encore dessus.
  { path: "/features", element: <Navigate to="/solutions" replace /> },
  { path: "/product/:slug", element: <ProductPage /> },
  { path: "/use-cases", element: <UseCasesPage /> },
  { path: "/agents", element: <AgentsPage /> },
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
    // Créer un projet d'une phrase : équipe, sets d'outils, machine, première mission.
    path: "/orgs/:workspaceSlug/new",
    element: (
      <ProtectedRoute>
        <ProjectGenesisPage />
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
  // Cyberlogie : sa propre coque (rail, panneau), hors d'AppShell comme Cyberpo.
  {
    path: "/app/:workspaceSlug/:projectSlug/logie/:appId?/:tab?/:sub?",
    element: (
      <ProtectedRoute>
        <CyberlogiePage />
      </ProtectedRoute>
    ),
  },
  // Cyberbuild : la même coque que Cyberlogie.
  {
    path: "/app/:workspaceSlug/:projectSlug/build/:projectId?/:tab?/:sub?",
    element: (
      <ProtectedRoute>
        <CyberbuildPage />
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
