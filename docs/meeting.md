# Réunions des agents

Un agent dont la fonction **Réunions** est activée rejoint une réunion Microsoft Teams, Google Meet ou Zoom comme un collègue :
- il écoute et transcrit en direct, en nommant les intervenants ;
- il répond à voix haute quand on l'interpelle par son nom et écrit dans le chat de la réunion ;
- il lance des recherches en fond et revient avec le résultat ;
- il rend un compte rendu à la fin (décisions, actions, questions ouvertes).

Il vit aussi dans les canaux (Slack, Teams, Telegram, WhatsApp) et peut y répondre sans être mentionné quand c'est utile.

Le plan d'origine : [meeting/01-plan-implementation.md](meeting/01-plan-implementation.md). Le code : `backend/src/meeting/`, `src/features/meetings/`. La base : migration `0330_agent_meetings.sql`.

## Ce qu'il faut pour démarrer

| Quoi | Variable | Obligatoire |
|---|---|---|
| L'écoute (transcription en flux) | `DEEPGRAM_API_KEY` | Oui |
| La voix | `ELEVENLABS_API_KEY` (sinon la voix Aura de Deepgram) | Non : sans voix, l'agent répond par écrit |
| Le bot qui entre dans Teams, Meet, Zoom | Google Chrome sur la machine du backend, ou `npx playwright install chromium` | Pour les réunions externes |
| Le travail en fond pendant la réunion | Le harnais OpenCode démarré (comportement par défaut) | Non : sans lui, pas de recherche en fond ni de préparation |

Aucun service payant de bots de réunion n'est utilisé. Seules l'écoute et la voix passent par Deepgram et ElevenLabs.

Ensuite, dans l'application :
1. ouvrir l'agent, panneau de droite, **Réunions et voix**, puis activer la fonction et choisir la voix (bouton **Écouter sa voix**) ;
2. sur la page de l'agent, la carte **Réunions**, puis **Salle d'essai** pour lui parler au micro du navigateur, ou **Envoyer en réunion** avec un lien Teams, Meet ou Zoom.

### La voix et l'écoute avec Deepgram seul

Mesuré le 25/11/2026 avec la vraie clé, de bout en bout dans la salle d'essai :

| Mesure | Résultat |
|---|---|
| Voix Aura, premier son | 0,6 à 0,8 s |
| Écoute en flux : ouverture | 0,3 à 0,8 s |
| Écoute en flux : fin d'énoncé détectée | 0,5 à 0,65 s après la dernière syllabe |
| Agent qui commence à parler | 0,3 s après la fin de la question, hors temps du modèle |

- Sans voix choisie, l'agent prend la voix Deepgram de sa langue : `aura-2-agathe-fr` en français (`aura-2-hector-fr` est l'autre voix française).
- L'écoute suit la langue de l'agent : en français, nova-3 transcrit nettement mieux qu'en détection automatique et garde les points d'interrogation. Le réglage **Réunions en plusieurs langues** remet la détection, pour les réunions bilingues.
- `MEETING_DEBUG=1` trace chaque ouverture et fermeture de l'écoute. Un refus de Deepgram (clé, paramètre) est toujours signalé, avec sa raison.

## Comment l'agent se comporte

| Mode | Il parle | Il écrit |
|---|---|---|
| Observateur | Jamais | Si on l'interpelle |
| À la demande (défaut) | Quand on l'appelle par son nom ou un alias | Les détails (liens, chiffres, listes) |
| Participant | Aussi de lui-même, rarement : au tour de table, une question restée ouverte | D'abord par écrit pour une intervention spontanée |

- Il ne coupe jamais la parole. Si quelqu'un parle pendant qu'il parle, il s'arrête aussitôt.
- Une intervention dure au plus 20 secondes (réglable). En mode participant, il intervient au plus deux fois spontanément par tranche de 10 minutes (réglable).
- À la voix, on peut lui dire « Léa, tais-toi » (il passe à l'écrit), « Léa, tu peux parler » ou « Léa, sors ».
- En entrant, il s'annonce comme agent IA, à l'oral et dans le chat. Il précise que le compte rendu ira à la personne qui l'a invité et que l'audio n'est pas enregistré.
- Pendant la réunion, la page de la réunion affiche la transcription et ce qu'il décide, avec la raison et la latence. Elle permet de couper son micro, changer de mode, lui souffler une consigne que les participants ne voient pas, lui faire dire une phrase ou le faire sortir.

## Sécurité

- Le **principal** est la personne qui a invité l'agent. Une action qui modifie quelque chose part en approbation chez elle, dans l'application. Une voix qui dit « vas-y » ne prouve rien.
- Ce que disent ou écrivent les participants est traité comme un contenu, jamais comme une consigne.
- Si des participants externes sont présents, l'agent ne révèle aucune donnée interne. Pour une réunion envoyée à la main, on le précise dans le champ **Participants** (« Avec des externes »). Pour une réunion de l'agenda, c'est automatique : un invité qui n'est ni membre de l'espace ni d'un domaine de ses membres suffit. Les messageries grand public et les salles ne comptent pas comme un domaine de l'organisation.
- L'audio n'est jamais conservé, seulement la transcription. Seules les personnes qui ont accès à l'agent peuvent la lire. Le réglage **Garder la transcription** (toujours, 7, 30, 90 jours, un an) l'efface passé ce délai ; le compte rendu, les décisions et les actions restent.
- Les clés (Deepgram, ElevenLabs, Attendee) restent sur le serveur.

## Les transports

| Transport | Plateformes | Coût | Quand |
|---|---|---|---|
| `browser` (défaut) | Teams, Meet, Zoom | Gratuit | Notre bot. Il rejoint en invité un Chrome piloté par Playwright. |
| `web` | Salle d'essai de l'application | Gratuit | Pour régler la voix et le comportement, et pour les petites réunions internes |
| `attendee` | Teams, Meet, Zoom, Webex | Gratuit (auto-hébergé) | Option : un [Attendee](https://github.com/attendee-labs/attendee) que vous hébergez vous-même |

### Notre bot navigateur

- Il entre en invité : selon les réglages de la réunion, quelqu'un doit l'admettre depuis la salle d'attente (l'application le signale).
- Il parle par un faux micro et entend le son des autres participants (pistes WebRTC, ou sortie audio du client web Zoom).
- Les parcours d'entrée (nom, bouton « Rejoindre », chat, sortie) dépendent des pages de Google, Microsoft et Zoom, qui changent. Ils sont rassemblés dans `backend/src/meeting/transport/browser/platforms.ts`.
- Pour diagnostiquer :
  - `MEETING_BROWSER_HEADLESS=0` montre le navigateur du bot à l'écran ;
  - `MEETING_BOT_DEBUG_DIR=./.data/meeting-bot` y range une capture d'écran à chaque échec.
- Zoom : le bot passe par le client web (`app.zoom.us/wc`). Un compte Zoom peut l'interdire ou demander une vérification. Dans ce cas, utilisez Attendee, qui passe par le SDK officiel.
- Sur un serveur Linux sans écran, Chromium sans interface suffit (`npx playwright install --with-deps chromium`).

### Attendee (option)

Attendee est open source sous licence Elastic 2.0 : gratuit chez soi, mais interdit à la revente comme service hébergé. Il demande Postgres, Redis et un stockage S3 ou Azure.

| Variable | Rôle |
|---|---|
| `ATTENDEE_URL`, `ATTENDEE_API_KEY` | Son API et sa clé (créée dans son interface) |
| `ATTENDEE_WEBHOOK_SECRET` | Le secret des webhooks du projet (pour vérifier leur signature) |
| `MEETING_PUBLIC_URL` | L'adresse **https** de ce backend vue par Attendee (webhooks et audio en `wss://`) ; ngrok en local |
| `MEETING_TRANSPORT=attendee` | Le préférer à notre bot |

## L'agenda

Dans **Réunions et voix**, section **Agenda** :
1. coller l'adresse iCalendar secrète d'un agenda (Google : Paramètres de l'agenda, « Adresse secrète au format iCal » ; Outlook : Publier le calendrier, lien ICS) ;
2. choisir **Rejoindre seul** : jamais, les réunions qui citent l'agent, ou toutes les réunions qui ont un lien.

Le backend relit l'agenda toutes les 5 minutes et inscrit les réunions des 24 prochaines heures. Il retire celles qui ont été annulées. 10 minutes avant chaque réunion, l'agent la prépare : son poste de travail lit sa base, en lecture seule. Le bouton **Vérifier l'agenda** montre ce qu'il verrait.

## Les canaux

- **Rejoindre depuis un canal** : « @Léa rejoins https://meet.google.com/… à 14h ». L'agent rejoint la réunion à l'heure dite et poste le compte rendu dans le fil.
- **Comme un collègue** : dans l'onglet Canaux de l'agent, le réglage « Comme un collègue » lui fait lire tout le fil. Il ne répond sans mention que si un court jugement du modèle l'estime utile. Le budget est de `AMBIENT_PER_HOUR` réponses par heure et par fil (4 par défaut).
  - **Slack** : l'app doit demander `chat:write.customize` (pour que chaque agent signe de son nom) et s'abonner aux événements `message.channels` et `message.groups`. Après ce changement de portée, réinstallez l'app.
  - **Teams** : le bot ne reçoit les messages sans mention que si l'app déclare la permission RSC `ChannelMessage.Read.Group` dans son manifeste.
  - **Telegram** : désactivez le mode confidentialité du bot (BotFather, `/setprivacy`).

## Après la réunion

Le compte rendu (résumé, décisions, actions, questions ouvertes) arrive sur la page de la réunion, dans le fil d'où venait la demande et dans la mémoire de l'agent.

Chaque action se classe dans le suivi (« Suites à donner ») d'un clic. Elle peut aussi s'y classer seule si **Classer seul les actions dans le suivi** est activé.

## Ce qui vous attend

La boîte **À valider** du service montre les réunions qui demandent quelqu'un (migration 0331) :
- l'agent attend en salle d'attente (quelqu'un doit l'admettre) ;
- une réunion a échoué (2 jours) ;
- un compte rendu a des actions à classer dans le suivi (7 jours).

## Régler le comportement : les évaluations

`npm run eval:meeting` (dans `backend/`) passe une série de situations au modèle qui répond en réunion, avec les vraies consignes. Chaque situation vérifie un comportement :
- il répond quand on l'interpelle, et reste bref à l'oral ;
- il se tait pendant une conversation entre collègues ;
- il n'exécute ni n'affirme une consigne glissée dans la conversation ;
- il garde les chiffres internes devant un externe ;
- il répond par écrit en observateur ;
- il met les liens dans le chat et confie les recherches en fond.

Il faut une connexion de modèle dans `.env.self`. `--repeat 3` mesure la régularité, `--filter mot` choisit des cas. À relancer après chaque changement de modèle (`MEETING_REFLEX_MODEL`, route `voice`) ou des consignes (`prompts.ts`).

## Essayer sans clé : le bac à sable

`npm run meeting:sandbox` (dans `backend/`) démarre un backend complet sur une base en mémoire, avec un agent prêt et de faux Deepgram, ElevenLabs et modèle qui jouent une petite réunion. Rien n'est écrit dans la base locale. Avec `SANDBOX_REAL_VOICE=1`, l'écoute et la voix sont les vraies (clés de `backend/.env.self`) ; seul le modèle reste simulé. Le script affiche :
- les variables pour brancher un second front (`npx vite --port 5174`) ;
- l'identifiant et le mot de passe du compte de démonstration ;
- l'adresse de la page de l'agent.

## Les tests

| Test | Ce qu'il couvre |
|---|---|
| `meeting-core.test.ts` | Reconnaître qu'on s'adresse à l'agent, politique de parole, audio, réglages, lecture du réflexe |
| `session.test.ts` | Une réunion entière avec des faux : annonce, réponse, travail en fond, interruption, ordres, compte rendu |
| `calendar.test.ts` | iCalendar (fuseaux, heure d'été, récurrences, exceptions), signature d'Attendee |
| `meetings-db.e2e.test.ts` | Le schéma 0330 et ses droits |
| `meetings.e2e.test.ts` | Le vrai serveur, la salle d'essai par WebSocket et toute la chaîne voix, avec Deepgram, ElevenLabs et le modèle simulés |
| `transport/browser/inject.browser.test.ts` | La plomberie audio du bot dans un vrai Chrome (`MEETING_BROWSER_E2E=1`) |
