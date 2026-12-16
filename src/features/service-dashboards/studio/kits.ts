/**
 * Ce que le studio sait de chaque atelier (26/11/2026).
 *
 * Routines, Outils et Profils d'accès se créent de la même façon — on décrit ce qu'on
 * veut à un agent, ou on l'assemble soi-même — et la page qui le permet est la
 * même pour les trois. Ne change d'un atelier à l'autre que ce qui est écrit :
 * le titre, l'exemple, les modèles, les suggestions de l'agent. C'est ici.
 */

export type StudioKind = "workflow" | "tool" | "pool";

export interface StudioTemplate {
  key: string;
  /** Le rayon du catalogue : les pastilles au-dessus de la grille. */
  category: string;
  name: string;
  /** Deux lignes, pas plus : la carte les coupe. */
  text: string;
  /** Ce qui part à l'agent quand on choisit ce modèle. */
  prompt: string;
}

export interface StudioKit {
  /** Le nom de l'atelier, accordé, tel qu'il s'écrit dans une phrase :
   *  « la routine », « de la routine », « Nouvelle routine », « la ». */
  the: string;
  of: string;
  fresh: string;
  it: "le" | "la";
  title: string;
  subtitle: string;
  placeholder: string;
  /** Le bouton sous le « ou ». */
  scratch: string;
  /** L'en-tête de la colonne de l'agent, dans l'onglet « Composer ». */
  builderLead: string;
  /** Ce que l'agent propose dans sa colonne, en une ligne chacun. */
  suggestions: string[];
  categories: string[];
  templates: StudioTemplate[];
}

export const STUDIO_KITS: Record<StudioKind, StudioKit> = {
  workflow: {
    the: "la routine", of: "de la routine", fresh: "Nouvelle routine", it: "la",
    title: "Créons votre routine",
    subtitle: "Décrivez ce qui doit se passer, et regardez-le devenir une routine en quelques secondes.",
    placeholder: "Quand un ticket arrive, évalue sa gravité et préviens l'équipe concernée",
    scratch: "Commencer de zéro",
    builderLead: "Décrivez n'importe quelle routine et je la construirai.",
    suggestions: [
      "Passage de relais entre deux agents",
      "Résumé quotidien des tâches ouvertes",
      "Tri des demandes entrantes",
      "Relance des approbations en attente",
    ],
    categories: ["Tous", "Ventes et CRM", "Assistance", "Marketing", "Productivité", "Ressources humaines"],
    templates: [
      {
        key: "daily-digest", category: "Productivité", name: "Résumé quotidien",
        text: "Chaque matin à 8 h, résumer les tâches ouvertes et l'envoyer à l'équipe.",
        prompt: "Chaque jour ouvré à 8 h, résume les tâches ouvertes de la mission en cours et envoie le résumé à l'équipe.",
      },
      {
        key: "ticket-routing", category: "Assistance", name: "Tri des tickets",
        text: "À la création d'un ticket, évaluer sa gravité et l'affecter.",
        prompt: "Quand un ticket est créé, analyse sa gravité. S'il est haut ou critique, affecte-le à l'astreinte et préviens le canal support.",
      },
      {
        key: "lead-qualification", category: "Ventes et CRM", name: "Qualification des leads",
        text: "À l'arrivée d'un lead, estimer son potentiel et l'attribuer.",
        prompt: "Quand un nouveau lead est créé, analyse son potentiel. S'il est fort, attribue-le à un commercial et crée la tâche de rappel.",
      },
      {
        key: "meeting-summary", category: "Productivité", name: "Compte rendu de réunion",
        text: "Quand une réunion se termine, en écrire le compte rendu et le diffuser.",
        prompt: "Quand une réunion se termine, rédige le compte rendu à partir de la transcription, liste les décisions et les actions, et envoie-le aux participants.",
      },
      {
        key: "weekly-watch", category: "Marketing", name: "Veille hebdomadaire",
        text: "Chaque lundi, rassembler les nouvelles des concurrents.",
        prompt: "Chaque lundi à 9 h, cherche les dernières nouvelles de nos concurrents, garde ce qui est nouveau et envoie-le par courriel.",
      },
      {
        key: "onboarding", category: "Ressources humaines", name: "Accueil d'un arrivant",
        text: "À l'ajout d'un collaborateur, bâtir son parcours d'arrivée.",
        prompt: "Quand un nouveau collaborateur est ajouté, construis son parcours d'arrivée personnalisé et crée les tâches correspondantes.",
      },
    ],
  },

  tool: {
    the: "l'outil", of: "de l'outil", fresh: "Nouvel outil", it: "le",
    title: "Créons votre outil",
    subtitle: "Décrivez ce que les agents doivent pouvoir faire, et l'API derrière devient un outil utilisable.",
    placeholder: "Notre Harbor interne : lister les images d'un projet et leurs vulnérabilités, en lecture seule",
    scratch: "Partir d'une page blanche",
    builderLead: "Décrivez l'outil dont vous avez besoin et j'en rédige le brouillon.",
    suggestions: [
      "Lire une API interne en lecture seule",
      "Importer une spécification OpenAPI",
      "Reprendre un modèle du catalogue",
      "Exposer un script maison aux agents",
    ],
    categories: ["Tous", "Interne", "Ventes et CRM", "Assistance", "Productivité", "Développement"],
    templates: [
      {
        key: "readonly-api", category: "Interne", name: "API interne en lecture",
        text: "Une API maison exposée aux agents, sans aucune écriture.",
        prompt: "Rédige un outil customisé qui expose notre API interne en lecture seule : lister et lire, jamais écrire.",
      },
      {
        key: "openapi", category: "Développement", name: "Spécification OpenAPI",
        text: "Importer un fichier OpenAPI et en tirer les opérations.",
        prompt: "Je vais te donner une spécification OpenAPI : rédige l'outil correspondant, opérations de lecture d'abord.",
      },
      {
        key: "ticketing", category: "Assistance", name: "Outil de ticketing",
        text: "Créer, commenter et clore un ticket depuis un agent.",
        prompt: "Rédige un outil qui permet de créer un ticket, le commenter et le clore sur notre outil d'assistance.",
      },
      {
        key: "crm", category: "Ventes et CRM", name: "Fiche client",
        text: "Lire une fiche client et y écrire un compte rendu.",
        prompt: "Rédige un outil qui lit une fiche client dans notre CRM et y ajoute un compte rendu d'échange.",
      },
      {
        key: "files", category: "Productivité", name: "Dépôt de fichiers",
        text: "Déposer et retrouver un document dans un espace partagé.",
        prompt: "Rédige un outil qui dépose un document dans notre espace partagé et sait le retrouver par son nom.",
      },
      {
        key: "script", category: "Interne", name: "Script maison",
        text: "Rendre appelable un script déjà écrit, avec ses paramètres.",
        prompt: "Rédige un outil qui rend appelable un script maison : ses paramètres, ce qu'il renvoie, et ce qu'il ne doit jamais faire.",
      },
    ],
  },

  pool: {
    the: "le profil d'accès", of: "du profil d'accès", fresh: "Nouveau profil d'accès", it: "le",
    title: "Composons votre profil d'accès",
    subtitle: "Un profil d'accès est ce qu'un agent a le droit d'atteindre. Décrivez son métier, et les ressources suivent.",
    placeholder: "Une chargée de support : notre base de connaissances, le ticketing, et rien d'autre",
    scratch: "Composer à la main",
    builderLead: "Dites-moi ce que l'agent doit pouvoir atteindre et je rassemble le profil.",
    suggestions: [
      "Le strict nécessaire d'un agent support",
      "Lecture seule sur les données clients",
      "Un set par équipe, sans recoupement",
      "Retirer ce qui n'a jamais servi",
    ],
    categories: ["Tous", "Assistance", "Ventes et CRM", "Production", "Direction"],
    templates: [
      {
        key: "support", category: "Assistance", name: "Set support",
        text: "Base de connaissances, ticketing, messagerie d'équipe.",
        prompt: "Compose un set d'outils pour un agent de support : base de connaissances, ticketing et messagerie d'équipe, rien d'autre.",
      },
      {
        key: "sales", category: "Ventes et CRM", name: "Set commercial",
        text: "CRM, agenda, modèles de proposition.",
        prompt: "Compose un set d'outils pour un agent commercial : CRM, agenda et modèles de proposition.",
      },
      {
        key: "readonly", category: "Direction", name: "Lecture seule",
        text: "Tout voir, ne rien modifier : un set d'observation.",
        prompt: "Compose un set d'outils en lecture seule : l'agent voit les données mais n'écrit nulle part.",
      },
      {
        key: "delivery", category: "Production", name: "Set production",
        text: "Dépôts, suivi des tâches, documentation technique.",
        prompt: "Compose un set d'outils pour un agent de production : dépôts de code, suivi des tâches et documentation technique.",
      },
      {
        key: "a2a", category: "Production", name: "Travail entre agents",
        text: "Les agents d'une même équipe, pour qu'ils s'appellent.",
        prompt: "Compose un set qui donne à l'agent l'accès aux autres agents de son équipe, pour qu'ils puissent s'appeler.",
      },
      {
        key: "minimal", category: "Assistance", name: "Minimum vital",
        text: "Ce qui a réellement servi le mois dernier, et rien de plus.",
        prompt: "Compose un set minimal : uniquement les ressources réellement utilisées le mois dernier.",
      },
    ],
  },
};
