// Les migrations qui suppriment ou réécrivent des données (DROP, TRUNCATE,
// DELETE, changement de type d'une colonne, renommage). Une branche qui en
// contient est signalée à la revue ; un déploiement en production qui en
// applique demande toujours une validation et part d'une sauvegarde.

const DESTRUCTIVE = /\b(drop\s+(table|column|schema|type|view|index)\b|truncate\b|delete\s+from\b|alter\s+table\b[^;]*\b(drop\b|rename\b|alter\s+column\b[^;]*\btype\b))/i;

/** Vrai si ce SQL supprime ou réécrit des données. */
export const isDestructiveSql = (sql: string) => DESTRUCTIVE.test(sql);

/** Un fichier de migration Drizzle de l'application. */
export const isMigrationFile = (file: string) => /^drizzle\/[^/]+\.sql$/.test(file);
