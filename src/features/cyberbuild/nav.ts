import {
  ChatsCircleIcon, GearSixIcon, ImagesIcon, ListChecksIcon, PaletteIcon, PencilRulerIcon, RobotIcon, SquaresFourIcon, SwatchesIcon, UsersThreeIcon,
  type Icon as PhosphorIcon,
} from "@phosphor-icons/react";

// La navigation de Cyberbuild, partagée par la page et le menu du Studio.

export interface NavItem { label: string; tab: string; icon: PhosphorIcon; hint: string }
export interface NavSection { key: string; label: string; icon: PhosphorIcon; items: NavItem[] }

export const SECTIONS: NavSection[] = [
  {
    key: "creer", label: "Créer", icon: PencilRulerIcon, items: [
      { label: "Studio", tab: "studio", icon: ChatsCircleIcon, hint: "Discuter avec la direction artistique, voir les œuvres se faire" },
      { label: "Vue d'ensemble", tab: "overview", icon: SquaresFourIcon, hint: "Où en est le projet, ce qui attend votre avis" },
      { label: "Travaux", tab: "jobs", icon: ListChecksIcon, hint: "Ce que font les agents, leurs critiques, vos validations" },
      { label: "Galerie", tab: "gallery", icon: ImagesIcon, hint: "Toutes les œuvres du projet, à exporter" },
    ],
  },
  {
    key: "marque", label: "Marque", icon: PaletteIcon, items: [
      { label: "Charte", tab: "brand", icon: SwatchesIcon, hint: "Couleurs, typographies, logo, ton : ce que chaque œuvre respecte" },
      { label: "Références", tab: "references", icon: ImagesIcon, hint: "Les images d'inspiration, décrites pour les agents" },
    ],
  },
  {
    key: "equipe", label: "Équipe", icon: UsersThreeIcon, items: [
      { label: "Agents", tab: "team", icon: UsersThreeIcon, hint: "Les agents de Cyberpo affectés au projet et leur rôle" },
      { label: "Pilote automatique", tab: "autopilot", icon: RobotIcon, hint: "Critique, reprises, exigence : ce que l'équipe fait seule" },
    ],
  },
];

export const SETTINGS: NavSection = {
  key: "reglages", label: "Réglages", icon: GearSixIcon, items: [
    { label: "Projet", tab: "settings", icon: GearSixIcon, hint: "Nom, discipline, archivage" },
  ],
};

export const ALL_SECTIONS = [...SECTIONS, SETTINGS];
export const sectionOfTab = (tab: string) => ALL_SECTIONS.find((s) => s.items.some((i) => i.tab === tab)) ?? SECTIONS[0]!;
