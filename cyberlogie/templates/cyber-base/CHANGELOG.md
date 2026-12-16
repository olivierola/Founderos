# Cyber Base : notes de version

Cyberlogie propose la mise à jour aux applications d'une version antérieure :
le nouveau noyau est posé par Cyberlogie, un agent adapte les fonctionnalités.

## 1.2.2 · 2026-12-12

- Les routes du socle rejoignent le noyau verrouillé : administration (`src/app/api/cyber-admin`), santé, comptes, Stripe et facturation. Cyberlogie les pose à chaque mise à jour ; une application passée par une version antérieure récupère ainsi l'administration des clients (1.1.0) et la version du template.

## 1.2.1 · 2026-12-12

- Sécurité des dépendances : nodemailer 10 (injection de commande SMTP, GHSA-c7w3-x93f-qmm8) et postcss ≥ 8.5.35 imposé à tout l'arbre (XSS dans la sortie CSS, GHSA-qx2v-qp2m-jg93). Pour une application existante : reprendre `package.json` (dépendance et bloc `overrides`) puis `npm install`.

## 1.2.0 · 2026-12-12

- Studio de Cyberlogie : l'aperçu annonce sa page courante et permet de sélectionner un élément pour le citer aux agents (`src/core/inspector.tsx`, monté dans `src/app/layout.tsx` en développement seulement). Pour une application existante : ajouter `<CyberInspector />` dans le `<body>` du layout racine, hors production.
- En-têtes de sécurité par défaut dans `next.config.ts` : nosniff, Referrer-Policy, Permissions-Policy ; en production, X-Frame-Options DENY et HSTS.

## 1.1.0 · 2026-12-11

- Administration du SaaS depuis Cyberlogie : suspendre ou rétablir un utilisateur (ses sessions sont fermées), changer le plan d'une organisation. Chaque action entre au journal d'audit.
- Les plans vendus sont déclarés dans cyber.yaml (`billing`) : Cyberlogie calcule le revenu mensuel.
- Déploiement sur un hôte Docker : le port publié se règle par `WEB_PORT` (plusieurs environnements sur le même hôte).

## 1.0.0 · 2026-12-11

- Première version : comptes (Better Auth), organisations et rôles, paiements Stripe, e-mails, clés d'API, webhooks, tâches de fond, fichiers, journal d'audit, drapeaux, FR et EN, administration de la base, CI, Dockerfile et chart Helm.
