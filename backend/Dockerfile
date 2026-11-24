# Image du backend Express. Le contexte de build est ce dossier : src/edge/ est
# la source des fonctions depuis le 23/11/2026, sans rien de supabase/.
#
#   docker build -t registry.interne/founderos/backend:0.1.0 backend
#   docker run -p 8787:8787 --env-file backend/.env registry.interne/founderos/backend:0.1.0
#
# Node 24 sur Debian (glibc), pas Alpine : le moteur d'agents (harnais OpenCode)
# utilise le SQLite intégré à Node et un binaire PTY précompilé pour glibc. Il a
# été validé sous Node 24 (docs/harness-opencode/01-plan-implementation.md).

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
ENV NODE_ENV=production \
    PORT=8787 \
    HARNESS_DIR=/var/lib/founderos/opencode \
    HOME=/var/lib/founderos
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
# Le disque du moteur d'agents (sessions, dossiers de travail des agents) : un
# volume en production (deploy/helm/founderos, backend.harness.persistence).
# Groupe 0 et droits de groupe : OpenShift lance le conteneur sous un UID
# arbitraire du groupe root.
RUN mkdir -p /var/lib/founderos/opencode && chown -R node:0 /var/lib/founderos && chmod -R g=u /var/lib/founderos
USER node
EXPOSE 8787
# Arrêt propre sur SIGTERM : index.ts laisse 25 s aux tâches de fond
# (EdgeRuntime.waitUntil). Donner au pod un terminationGracePeriodSeconds ≥ 30.
CMD ["node", "dist/index.js"]
