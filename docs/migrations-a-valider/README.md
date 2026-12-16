# Migration en attente

`archive_unused_tables.sql` n'est **pas appliquée**. Elle fait passer dans un schéma `inutiles` les 51 tables des modules retirés le 24/11/2026, au lieu de les supprimer.

Elle était dans `inutiles/migrations-a-valider/`. Ce dossier a été supprimé le 28/11/2026 ; ce fichier-ci a été gardé parce qu'il reste du travail à faire, pas du code mort.

Pour l'appliquer : la copier dans `supabase/migrations` sous le numéro suivant, après les vérifications écrites en tête du fichier.
