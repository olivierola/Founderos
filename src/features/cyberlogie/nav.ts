import {
  AppWindowIcon, BinocularsIcon, ChartLineUpIcon, ChatsCircleIcon, CloudIcon, CodeIcon, CurrencyEurIcon, DatabaseIcon, FileTextIcon, FlowArrowIcon,
  GaugeIcon, GearSixIcon, GlobeIcon, HammerIcon, HeartbeatIcon, KeyIcon, ListChecksIcon, RobotIcon, RocketLaunchIcon, ShieldCheckIcon,
  SquaresFourIcon, StorefrontIcon, TagIcon, TerminalWindowIcon, UsersIcon, UsersThreeIcon,
  type Icon as PhosphorIcon,
} from "@phosphor-icons/react";

// La navigation de Cyberlogie, partagée par la page (rail + panneau) et le
// Studio (menu). Les sections suivent la vie d'un logiciel : le créer, le
// livrer (CI/CD), l'observer, le sécuriser, gérer ses données, le vendre.

export interface NavItem { label: string; tab: string; icon: PhosphorIcon; hint: string }
export interface NavSection { key: string; label: string; icon: PhosphorIcon; items: NavItem[] }

export const SECTIONS: NavSection[] = [
  {
    key: "creer", label: "Créer", icon: HammerIcon, items: [
      { label: "Studio", tab: "studio", icon: ChatsCircleIcon, hint: "Discuter avec les agents, voir l'application se construire" },
      { label: "Vue d'ensemble", tab: "overview", icon: SquaresFourIcon, hint: "Où en est l'application, la prochaine étape" },
      { label: "Spec", tab: "spec", icon: FileTextIcon, hint: "Le cahier des charges rédigé avec le pilote" },
      { label: "Tâches", tab: "tasks", icon: ListChecksIcon, hint: "Ce que font les agents, ce qui attend votre validation" },
      { label: "Code", tab: "code", icon: CodeIcon, hint: "Parcourir le dépôt et son historique" },
    ],
  },
  {
    key: "cicd", label: "CI/CD", icon: FlowArrowIcon, items: [
      { label: "Livraison", tab: "delivery", icon: GaugeIcon, hint: "Fréquence, délai, échecs : la santé de la livraison" },
      { label: "Pipelines", tab: "ci", icon: FlowArrowIcon, hint: "Les vérifications lancées à chaque changement" },
      { label: "Environnements", tab: "deploy", icon: RocketLaunchIcon, hint: "Aperçu, staging, production : publier et revenir en arrière" },
      { label: "Releases", tab: "releases", icon: TagIcon, hint: "Les versions publiées et leurs notes" },
      { label: "Domaines", tab: "domains", icon: GlobeIcon, hint: "Brancher un nom de domaine" },
    ],
  },
  {
    key: "observer", label: "Observer", icon: HeartbeatIcon, items: [
      { label: "Tableau de bord", tab: "observe", icon: ChartLineUpIcon, hint: "Trafic, temps de réponse, erreurs, disponibilité" },
      { label: "Journaux", tab: "logs", icon: TerminalWindowIcon, hint: "Lire et filtrer les journaux en direct" },
    ],
  },
  {
    key: "securite", label: "Sécurité", icon: ShieldCheckIcon, items: [
      { label: "Posture", tab: "security", icon: ShieldCheckIcon, hint: "La note de sécurité et ce qu'il faut corriger" },
      { label: "Veille", tab: "watch", icon: BinocularsIcon, hint: "Failles connues, paquets en retard, fin de vie" },
    ],
  },
  {
    key: "donnees", label: "Données", icon: DatabaseIcon, items: [
      { label: "Base de données", tab: "database", icon: DatabaseIcon, hint: "Tables, schéma, requêtes SQL, migrations, sauvegardes" },
      { label: "Secrets", tab: "secrets", icon: KeyIcon, hint: "Variables et secrets, par environnement" },
    ],
  },
  {
    key: "business", label: "Business", icon: StorefrontIcon, items: [
      { label: "Revenus", tab: "revenue", icon: CurrencyEurIcon, hint: "Abonnements et chiffre d'affaires" },
      { label: "Clients", tab: "customers", icon: UsersIcon, hint: "Les comptes clients de l'application" },
    ],
  },
  {
    key: "equipe", label: "Équipe", icon: UsersThreeIcon, items: [
      { label: "Agents", tab: "team", icon: UsersThreeIcon, hint: "Les agents de Cyberpo affectés à l'application" },
      { label: "Pilote automatique", tab: "autopilot", icon: RobotIcon, hint: "Ce que l'équipe fait sans vous demander" },
    ],
  },
];

export const SETTINGS: NavSection = {
  key: "reglages", label: "Réglages", icon: GearSixIcon, items: [
    { label: "Application", tab: "settings", icon: AppWindowIcon, hint: "Nom, dépôt, template" },
    { label: "Formule et cibles", tab: "targets", icon: CloudIcon, hint: "Où l'application tourne et à quel coût" },
  ],
};

/** Les anciens onglets, fondus dans d'autres. */
export const ALIASES: Record<string, string> = { pilot: "studio", preview: "studio", vars: "secrets" };

export const ALL_SECTIONS = [...SECTIONS, SETTINGS];
export const resolveTab = (tab: string) => ALIASES[tab] ?? tab;
export const sectionOfTab = (tab: string) => ALL_SECTIONS.find((s) => s.items.some((i) => i.tab === resolveTab(tab))) ?? SECTIONS[0]!;
