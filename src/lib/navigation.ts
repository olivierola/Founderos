import {
  SparkleIcon,
  KanbanIcon,
  AtomIcon,
  HandshakeIcon,
  RobotIcon,
  ScalesIcon,
  PuzzlePieceIcon,
  GearSixIcon,
  GaugeIcon,
  ChartPieIcon,
  BellIcon,
  TableIcon,
  SquaresFourIcon,
  BooksIcon,
  WarningIcon,
  ScrollIcon,
  EyeIcon,
  WalletIcon,
  HardDrivesIcon,
  PulseIcon,
  WarningOctagonIcon,
  GraduationCapIcon,
  ChalkboardTeacherIcon,
  CircuitryIcon,
  StackIcon,
  ExamIcon,
  FlaskIcon,
  CubeIcon,
  RocketIcon,
  CoinsIcon,
  BroomIcon,
  TagIcon,
  TestTubeIcon,
  ChartLineUpIcon,
  ShieldStarIcon,
  FadersIcon,
  SealCheckIcon,
  SirenIcon,
  DatabaseIcon,
  ClockCounterClockwiseIcon,
  PlugsConnectedIcon,
  FlowArrowIcon,
  UserCircleIcon,
  BuildingsIcon,
  UsersThreeIcon,
  ShieldCheckIcon,
  CreditCardIcon,
  LockKeyIcon,
  FingerprintIcon,
  GithubLogoIcon,
  MagicWandIcon,
  MonitorIcon,
  GitPullRequestIcon,
  GitForkIcon,
  TargetIcon,
  StampIcon,
  IdentificationBadgeIcon,
  FunnelIcon,
  SteeringWheelIcon,
  ShieldCheckeredIcon,
  ShieldWarningIcon,
  CrosshairIcon,
  type Icon,
} from "@phosphor-icons/react";

export interface SubNavItem {
  label: string;
  slug: string;
  /** Duotone (Phosphor) icon rendered beside the tab label in the SecondarySidebar. */
  icon?: Icon;
  /** Optional section label. When set, the SecondarySidebar renders a divider + label above this item. */
  group?: string;
  /** Optional slug of the parent sub-item; when set, this item is a nested child rendered inside an accordion. */
  parent?: string;
}

/**
 * Product zones — the top-level story the PrimarySidebar tells, top to bottom.
 * RUN = where the AI workforce does the work · CONTROL = the governance/control
 * plane an enterprise buyer (RSSI / Head of AI) signs off on · CONNECT = the
 * hands (integrations) · ADMIN = l'organisation, les accès, l'installation et
 * l'abonnement (l'ancien dashboard Admin, fusionné ici).
 */
export type ZoneId = "run" | "control" | "connect" | "admin";

export interface Zone {
  id: ZoneId;
  /** Short label rendered above the zone's icons in the rail. */
  label: string;
  /** When true, the rail visually emphasises this zone (the deluxe/control-plane pitch). */
  emphasis?: boolean;
}

export const ZONES: Zone[] = [
  { id: "run", label: "Run" },
  { id: "control", label: "Control", emphasis: true },
  { id: "connect", label: "Connect" },
  { id: "admin", label: "Administration" },
];

/**
 * Dashboards — the top-level context switch. Every dashboard shares the exact
 * same shell (navbar + two sidebars); only the set of modules shown in the
 * PrimarySidebar changes. Modules tagged "both" appear in every dashboard.
 *
 * "Outils IA" and "Data & Simulations" were retired: the tools they exposed as
 * modules (vibe code, test runs, simulations) are now owned by SPECIALIZED
 * AGENTS — a studio agent drives the same engine and hands back a structured
 * session artifact. Their pages stay routed via HIDDEN_MODULES so deep links
 * and configuration surfaces keep working; they're simply no longer a place you
 * navigate to. The remaining dashboards are "workforce" and the per-service
 * dashboards created by users.
 */
export type DashboardId = "workforce";
export const DEFAULT_DASHBOARD: DashboardId = "workforce";

export interface DashboardDef {
  id: DashboardId;
  label: string;
  description: string;
  icon: Icon;
  /** Tailwind bg class for the icon tile in the switcher. */
  color: string;
}
// Un seul dashboard depuis la fusion avec l'Admin : les agents, leur gouvernance
// et l'administration de l'organisation, dans le même rail.
export const DASHBOARDS: DashboardDef[] = [
  { id: "workforce", label: "Organisation", description: "Réglages partagés, gouvernance et administration", icon: RobotIcon, color: "bg-primary" },
];

export interface ModuleNavItem {
  slug: string;
  label: string;
  icon: Icon;
  /** Tailwind text color class for the module icon (soft, per-module hue) */
  color: string;
  subItems: SubNavItem[];
  /** Which product zone this module belongs to in the PrimarySidebar (defaults to "run"). */
  zone?: ZoneId;
  /** Which dashboard this module belongs to (defaults to "workforce"). "both"
   *  shows it in every dashboard (e.g. Integrations, Settings). */
  dashboard?: DashboardId | "both";
  /**
   * When true, the SecondarySidebar renders one entry per `group` (a top-level
   * "section" tab pointing at the group's first item), and a horizontal SubTabBar
   * renders the items inside the active group. Used by SaaS Analytics, where the
   * groups are the primary axis and the pages are tabs within each group.
   */
  groupsAsTabs?: boolean;
}

/** Modules belonging to a zone, optionally filtered to a dashboard. */
export function modulesInZone(id: ZoneId, dashboard?: DashboardId): ModuleNavItem[] {
  return MODULES.filter((m) =>
    (m.zone ?? "run") === id &&
    (!dashboard || (m.dashboard ?? "workforce") === dashboard || m.dashboard === "both"));
}

/** The dashboard a module belongs to ("workforce" by default). */
export function dashboardOfModule(slug: string | undefined): DashboardId | "both" {
  if (!slug) return DEFAULT_DASHBOARD;
  return MODULES.find((m) => m.slug === slug)?.dashboard ?? DEFAULT_DASHBOARD;
}

/** The landing route slug of a dashboard = its first non-shared module. */
export function dashboardLandingSlug(id: DashboardId): string {
  const first = MODULES.find((m) => (m.dashboard ?? "workforce") === id);
  return first?.slug ?? "hq";
}

/** Ordered, de-duplicated list of group labels for a module (skips ungrouped items). */
export function moduleGroups(module: ModuleNavItem): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of module.subItems) {
    if (s.group && !seen.has(s.group)) {
      seen.add(s.group);
      out.push(s.group);
    }
  }
  return out;
}

/** The group a given sub-slug belongs to (carrying forward the last seen group). */
export function groupOfSlug(module: ModuleNavItem, slug: string): string | undefined {
  let current: string | undefined;
  for (const s of module.subItems) {
    if (s.group) current = s.group;
    if (s.slug === slug) return current;
  }
  return undefined;
}

/** All sub-items belonging to a group (items inherit the last declared group). */
export function itemsInGroup(module: ModuleNavItem, group: string): SubNavItem[] {
  const out: SubNavItem[] = [];
  let current: string | undefined;
  for (const s of module.subItems) {
    if (s.group) current = s.group;
    if (current === group) out.push(s);
  }
  return out;
}

/**
 * La coquille de l'organisation (refonte du 24/11/2026) : ce qui se règle une
 * fois pour toute l'organisation. Le travail quotidien (agents, missions,
 * ressources) vit dans les espaces (dashboards de service) ; la liste d'agents
 * en double, AI Ops infra, Fine-tuning, DevOps, Simulations, Test runs et
 * Vibe Code en page sont partis dans inutiles/ (voir inutiles/README.md).
 */
const GOVERNANCE_TO_ADMIN: Record<string, string> = {
  guardrails: "gov-guardrails", "agent-access": "gov-access", prompts: "gov-prompts",
  costs: "gov-costs", "ops-incidents": "gov-incidents",
};
/** Les anciens onglets AI Ops qui ont survécu, et leur nouvelle adresse. */
export const AIOPS_TO_AGENT: Record<string, string> = { "ops-models": "models", "ops-harness": "reliability" };

/** L'adresse d'un ancien onglet AI Ops ou Gouvernance. */
export function aiopsTabPath(ws: string, proj: string, slug: string): string {
  if (GOVERNANCE_TO_ADMIN[slug]) return `/app/${ws}/${proj}/admin/${GOVERNANCE_TO_ADMIN[slug]}`;
  if (AIOPS_TO_AGENT[slug]) return `/app/${ws}/${proj}/agent/${AIOPS_TO_AGENT[slug]}`;
  return `/app/${ws}/${proj}/hq/dashboard`;
}

export const MODULES: ModuleNavItem[] = [
  {
    slug: "hq",
    label: "Vue d'ensemble",
    icon: SparkleIcon,
    color: "text-primary",
    zone: "run",
    subItems: [
      { label: "Tableau de bord", slug: "dashboard", icon: GaugeIcon },
    ],
  },
  // Ce que l'entreprise est et cherche à accomplir (0212 → 0215) : le même
  // contexte alimente le prompt de chaque agent.
  {
    slug: "company",
    label: "Entreprise",
    icon: BuildingsIcon,
    color: "text-amber-400/70",
    zone: "run",
    subItems: [
      { label: "Contexte", slug: "context", icon: BuildingsIcon },
      { label: "Objectifs", slug: "objectives", icon: TargetIcon },
      { label: "Carte", slug: "graph", icon: GitForkIcon },
      { label: "Retour sur investissement", slug: "roi", icon: CoinsIcon },
    ],
  },
  // Ce que tous les agents de l'organisation partagent : compétences, serveurs
  // MCP, modèles, et la mesure de leur fiabilité. Les agents eux-mêmes se
  // trouvent et se règlent dans leur espace.
  {
    slug: "agent",
    label: "Outils des agents",
    icon: RobotIcon,
    color: "text-white",
    zone: "run",
    subItems: [
      { label: "Compétences", slug: "skills", group: "Compétences", icon: PuzzlePieceIcon },
      // Les parcours qui apprennent un outil à quelqu'un, guidés dans l'outil même
      // par l'extension (0218), faits de compétences démontrées.
      { label: "Formations", slug: "training", group: "Compétences", icon: ChalkboardTeacherIcon },
      { label: "Serveurs MCP", slug: "mcp", group: "Connexions", icon: PlugsConnectedIcon },
      { label: "Modèles", slug: "models", group: "Modèles", icon: CircuitryIcon },
      // La boucle des agents mesurée : rattrapages, cache, modèles choisis.
      { label: "Fiabilité", slug: "reliability", group: "Modèles", icon: PulseIcon },
    ],
  },
  // Le slug « admin » garde les adresses /admin/<onglet> : les liens envoyés
  // restent valables.
  {
    slug: "admin",
    label: "Administration",
    icon: GearSixIcon,
    color: "text-muted-foreground",
    zone: "admin",
    // Les trois sections de l'ancien dashboard Admin, au complet et dans son
    // ordre. (« Connecteurs » en était sorti avant la fusion : connecter une app
    // relève de ce que les agents peuvent faire, voir les Connexions du service.)
    subItems: [
      { label: "Organisation", slug: "organisation", group: "Administration", icon: BuildingsIcon },
      { label: "Accès", slug: "access", icon: ShieldCheckIcon },
      { label: "Membres", slug: "members", icon: UsersThreeIcon },
      { label: "Espaces de travail", slug: "workspaces", icon: KanbanIcon },
      // Connecter un dépôt est un préalable de l'agent Vibe Code.
      { label: "Dépôts", slug: "repositories", icon: GithubLogoIcon },
      { label: "Sécurité", slug: "security", icon: LockKeyIcon },
      // SSO de l'entreprise : fournisseur d'identité et rôles par groupe.
      { label: "Authentification", slug: "sso", icon: IdentificationBadgeIcon },
      // Slug de D6 conservé : les liens des notifications déjà envoyées restent valables.
      { label: "Approbations", slug: "approbations-prd", icon: StampIcon },
      // Réglages et diagnostic de l'installation (G4), servis par le backend Express.
      { label: "Installation", slug: "installation", icon: GaugeIcon },
      // « qu'ai-je le droit de faire ? » et « où sont passés mes crédits ? » : deux onglets.
      { label: "Abonnements", slug: "subscription", group: "Abonnements", icon: SparkleIcon },
      { label: "Consommation", slug: "usage", icon: GaugeIcon },
      { label: "Facturation", slug: "billing", icon: CreditCardIcon },
      { label: "Garde-fous", slug: "gov-guardrails", group: "Gouvernance IA", icon: ShieldCheckIcon },
      // Juste sous les garde-fous : c'est ce qui les rend applicables.
      { label: "Jugement rapide", slug: "gov-typesafe", icon: ScalesIcon },
      { label: "ContextIQ", slug: "gov-contextiq", icon: FunnelIcon },
      { label: "AgentPilot", slug: "gov-agentpilot", icon: SteeringWheelIcon },
      { label: "PolicyGuard", slug: "gov-policyguard", icon: ShieldCheckeredIcon },
      { label: "SentinelFlow", slug: "gov-sentinelflow", icon: ShieldWarningIcon },
      { label: "Accès agents", slug: "gov-access", icon: FingerprintIcon },
      { label: "Prompts", slug: "gov-prompts", icon: EyeIcon },
      { label: "Dépenses", slug: "gov-costs", icon: WalletIcon },
      { label: "Incidents", slug: "gov-incidents", icon: SirenIcon },
      { label: "Périmètre pentest", slug: "gov-pentest-scope", icon: CrosshairIcon },
    ],
  },
  // NOTE: the former "Settings" module was folded into the Admin dashboard,
  // itself merged into this one as the « Administration » module above. Its
  // pages are reused there; old settings/* links redirect.
  // The former "Integrations" module (Connected/Catalog/Credentials Vault/API
  // Keys/Webhooks/Automation) was folded the same way, into a single
  // "Connecteurs" tab — just the app catalog + connect action; the other
  // sub-tabs were dropped, not moved. Old integrations/* links redirect.
];

/**
 * Modules routés mais absents de la navigation. Vide depuis la refonte du
 * 24/11/2026 : les anciens (AI Ops infra, Fine-tuning, DevOps, Simulations,
 * Test runs, Dépôts, Vibe Code) sont dans inutiles/front, leurs adresses
 * ramènent à l'accueil (router.tsx, FROZEN_PREFIXES).
 */
export const HIDDEN_MODULES: ModuleNavItem[] = [];

export function findModule(slug: string) {
  return MODULES.find((m) => m.slug === slug) ?? HIDDEN_MODULES.find((m) => m.slug === slug);
}
