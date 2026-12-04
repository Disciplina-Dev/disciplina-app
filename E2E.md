# E2E.md — Checklist de non-régression runtime (full-stack)

Ce document liste les **flux métier critiques** de Disciplina déroulés pendant l'exécution réelle de l'application (front → route/GraphQL → service → DB → external). Il sert de checklist manuelle pour vérifier, après un déploiement ou une évolution, qu'aucun parcours n'a régressé.

Ce n'est pas un fichier de tests exécutable : c'est un référentiel. Pour la philosophie des tests component automatisés, voir [`back/HOWTOTEST.md`](back/HOWTOTEST.md). La correspondance flux ↔ tests vitest est en [§5](#5-correspondance-flux--tests-automatisés-existants).

---

## 1. Mode d'emploi

**Quand dérouler** : avant un merge sur `prod`, après chaque déploiement, après une modification touchant l'auth, les serveurs GraphQL ou une intégration `external/`.

**Pré-requis runtime** :
```sh
docker compose up
```
Démarre la stack complète : `sql-db` (MySQL), `nosql-db` (MongoDB), `ollama`, backend sur `:4000`, frontend sur `:5173`.

**Convention de statut** (à reporter par scénario lors d'une passe) :

| Symbole | Signification |
|---|---|
| ✅ | Flux OK |
| ⚠️ | Dépend d'un service external (peut échouer sans que le code ait régressé) |
| ❌ | Régression constatée |

**Liveness** : il n'existe **pas d'endpoint `/health`** (voir [§6](#6-améliorations-proposées)). Le signal de vie le plus simple = un login réussi (flux 1) qui retourne un cookie de session.

---

## 2. Rôles × espaces front

Sources : `front/disciplina-front/src/store/authStore.ts`, `front/disciplina-front/src/router/index.tsx`, `back/src/types/user.types.ts`.

| Rôle | Espace front | Périmètre principal |
|---|---|---|
| `COMMERCIAL` | `/commercial` | Dashboard, KPI, Analyses de Besoin, portefeuille entreprises, blacklist, sourcing SIRET, relances, todos |
| `RH` | `/rh` | Candidats (liste/fiche/questionnaire), matching, calendrier, ABs reçues, relances, todos |
| `PEDA` (+ `AD`/`GESTION`) | `/peda` | Suivi absences, modèles de mail |
| `AD` / `GESTION` | `/admin` | CRUD utilisateurs, config Drive/secteurs |
| `ENTREPRISE` | `/entreprise` | Remplir Analyse de Besoin, gérer apprentis, RDV, profils matchés |
| Public (token/signature) | `/booking/:slug`, `/external/matching/:signature`, `/external/interview/:signature`, `/external/authenticate?sig=…`, `/external/cv-import/:signature` — les anciens liens `/public/{match,interview,cv-import}/:signature` (mails pré-migration) sont redirigés vers `/external/authenticate?sig=…` | Parcours invités sans compte |

---

## 3. Flux critiques

Gabarit de chaque bloc : **Préconditions · Étapes (UI) · Chaîne technique · Résultat attendu · External · Test vitest · Statut**.

Le « résultat attendu » vérifie les 3 portes de sortie AAAC ([`back/HOWTOTEST.md`](back/HOWTOTEST.md) §1) : (1) réponse HTTP, (2) état persisté relu via une autre requête API, (3) appel au service external.

---

### 3.1 Authentification

- **Préconditions** : un utilisateur existe en base (`users`, MySQL).
- **Étapes** : `LoginPage` (`:5173`) → saisir email/mot de passe → soumettre.
- **Chaîne** : `POST /api/auth/login` → `controller.login` → `UserService.login` (bcrypt compare + JWT). Pose des cookies httpOnly (access + refresh) + un cookie CSRF lisible en JS. Puis `GET /api/auth/me`, `POST /api/auth/refresh` (rotation du refresh token), `POST /api/auth/logout`.
- **Résultat attendu** : (1) 200, **aucun token dans le body** ; (2) `GET /me` avec le cookie retourne le profil ; `refresh` invalide l'ancien refresh token (réutilisation → session révoquée) ; (3) n/a.
- **External** : aucun.
- **Test vitest** : `rest/auth/__tests__/cookieAuth.test.ts`, `csrf.test.ts`, `passwordPolicy.test.ts`, `rateLimiter.test.ts` (429 après 10 requêtes), `sensitive-fields.test.ts`.
- **Statut** : _à remplir_

### 3.2 Google OAuth

- **Étapes** : bouton « Se connecter avec Google » → redirection Google → retour sur `GoogleAuthCallback`.
- **Chaîne** : `POST /api/auth/google/uri` → `googleOAuth.generateAuthUrl` ; callback `GET /auth/google` → `POST /api/auth/google/token` → `exchangeCode` ; `/google/status`, `/google/disconnect`.
- **Résultat attendu** : (1) URL d'auth générée avec `state` signé ; (3) échange du code → token stocké côté user.
- **External** : ⚠️ Google OAuth.
- **Test vitest** : aucun (gap).
- **Statut** : _à remplir_

### 3.3 Gestion candidats / fiche

- **Étapes** : RH → `ListeCandidats` (pagination, filtres, recherche) → ouvrir une `FicheCandidat` → modifier un champ → uploader un avatar.
- **Chaîne** : GraphQL `/api/graphql/candidates` — `candidatesPage`, `candidate`, `updateCandidate` → `CandidateRepository` (Mongo). REST `POST /api/candidates/:id/avatar` (validation MIME par contenu réel, pas par déclaration).
- **Résultat attendu** : (1) liste camelCase paginée, filtres (`tpType`, `status`, `drivingLicenseB`, `geographicMobility`, `desiredSectors`) et recherche `$text`/`$regex` fonctionnels ; (2) modif relue via `candidate(id)` ; avatar SVG/HTML déguisé/vide **refusé**.
- **External** : Google Drive (dossier candidat) pour `createCandidateDriveFolder`. ⚠️
- **Test vitest** : `graphql/candidate/__tests__/{query,mutation,history}.test.ts`, `rest/candidates/__tests__/avatarMime.test.ts`.
- **Statut** : _à remplir_

### 3.4 Sourcing SIRET

- **Étapes** : COMMERCIAL → `Sourcing` → recherche par SIREN/SIRET ou multicritères.
- **Chaîne** : `POST /api/sourcing/search`, `GET /api/sourcing/:siren`, `GET /api/sourcing/:siret`, `POST /api/sourcing/multicriteria` → `SourcingService` (INSEE Sirene + DuckDuckGo + scraper + Ollama). Court-circuite l'appel INSEE si le SIREN entier est blacklisté.
- **Résultat attendu** : (1) résultats enrichis ; branche blacklist correcte ; (3) appels INSEE/DDG/Ollama.
- **External** : ⚠️⚠️ INSEE + DDG + scraper + Ollama (blast radius large).
- **Test vitest** : `rest/sourcing/__tests__/searchBySiren.test.ts` (branches blacklist uniquement).
- **Statut** : _à remplir_

### 3.5 Analyse de Besoin (AB)

- **Étapes** : ENTREPRISE `FormulaireAB` ou COMMERCIAL `CreateAB` → remplir → soumettre ; générer le PDF.
- **Chaîne** : GraphQL `/api/graphql/needs-analysis` — `createNeedsAnalysis`, `updateNeedsAnalysis`, `needsAnalysesByCompany` → Mongo. PDF : `GET /api/needs-analysis/:id/pdf`, `/signature/mandat-pdf`, `/catalogue-pdf` → `NeedsAnalysisService` → `PdfService`. Lien Drive : `GET /api/needs-analysis/:id/ab-drive` (302 vers le PDF archivé, résolu à la demande pour les AB antérieures à `ab_drive_url`).
- **Résultat attendu** : (1) AB persistée ; (2) relue via `needsAnalysesByCompany` ; PDF généré (content-type `application/pdf`) ; (3) le bouton « Ouvrir l'AB dans le Drive » redirige vers le PDF du Drive (copie signée si l'AB est signée), 404 si aucune archive. L'« Adresse de réalisation du contrat », facultative, est reprise sur le PDF et dans le dossier Filiz (`contractInformations.realizationAddress`) ; à défaut, l'adresse du siège social reste le lieu du contrat.
- **External** : Drive (upload signé). ⚠️
- **Test vitest** : `graphql/needsAnalysis/__tests__/needsAnalysis.test.ts` (partiel), `rest/needsAnalysis/__tests__/abDrive.test.ts` (lien Drive), `services/__tests__/abDriveArchive.test.ts` (archivage).
- **Statut** : _à remplir_

### 3.6 Matching

- **Étapes** : RH → `Matching` → lancer un match sur une offre → ajouter/retirer des candidats → créer une session de match.
- **Chaîne** : GraphQL `/api/graphql/offers` — `matchOffer`, `addCandidateToOffer`, `removeCandidateFromOffer`, `updateMatchedCandidateStatus`, `createMatchSession(offerId, companyEmail, candidates)` → `MatchLinkService` / `MatchMailService` (lien signé + email Gmail). Offres/matches en Mongo.
- **Résultat attendu** : (1) candidats matchés retournés ; statut `MATCHED`/`NOT_MATCHED` cohérent ; (2) relu via `offer(id)` ; (3) email de match envoyé, session `external_access` reference 3 (entretien) créée + email d'invitation envoyé pour les candidats acceptés.
- **External** : ⚠️ Gmail.
- **Test vitest** : `graphql/offers/__tests__/{query,mutation}.test.ts`, `services/__tests__/MatchLinkService.test.ts`.
- **Statut** : _à remplir_

### 3.7 Comparateur public (match)

- **Étapes** : entreprise reçoit un lien `/external/authenticate?sig=…` → ouvre le lien (lien magique sans code, expiration armée à J+7) → cookie `disc_at` posé → redirection `/external/matching/:signature` → compare les profils → soumet ses réponses.
- **Chaîne** : `POST /api/external/:signature/authenticate` (cookie `EXTERNAL_GUEST`), `GET /api/external/:signature/match/{candidates,cv/:candidateId,completion}`, `POST /:signature/match/answers` → `MatchAccessService` (`external_access` reference 2) + `MatchMailService`.
- **Résultat attendu** : signature inconnue rejetée (404), lien expiré → **410** ; création refusée si un candidat proposé n'a pas consenti au partage (`data_sharing`) — sinon la vue entreprise serait vide ; après auth (cookie), candidats (avec consentement `data_sharing`) + CV accessibles ; réponses persistées (déclenche le flux entretien) ; session déjà finalisée → **409** ; re-soumettre une session COMPLETED → 409 sans changement.
- **External** : ⚠️ Gmail (template `proposition_candidat` sans code/identifiant).
- **Test vitest** : `services/__tests__/MatchAccessService.test.ts`, `rest/external/__tests__/{matchCompleted,matchConsent}.test.ts`.

### 3.8 Entretiens

- **Étapes** : candidat accepté reçoit un email avec un lien `/external/authenticate?sig=…` → ouvre le lien (lien magique sans code, expiration armée à J+7) → cookie `disc_at` posé → redirection `/external/interview/:signature` → choisit un créneau → réserve.
- **Chaîne** : `POST /api/external/:signature/authenticate` (cookie `EXTERNAL_GUEST`), `GET /api/external/:signature/interview/slots`, `POST /:signature/interview/book` → `ExternalInterviewService` (`external_access` reference 3 : offer = `external_id`, candidate = `reference_key`) + `InterviewMailService`. Occupation croisée agenda Google du RH (freebusy) + créneaux déjà réservés par d'autres candidats.
- **Résultat attendu** : (1) lien valide → cookie, session déjà finalisée → **"Démarche déjà finalisée"** ; créneau déjà pris marqué occupé ; réservation d'un créneau libre → historique (candidat + offre) + notif RH `interview_booked` ; créneau pris/chevauchant une période occupée → **409 race-safe sous concurrence** ; re-réservation sur session `COMPLETED` → 409.
- **External** : ⚠️ Google Calendar.
- **Test vitest** : `rest/external/__tests__/interviewFlow.test.ts`, `services/__tests__/MatchAccessService.test.ts` (déclenchement), `services/__tests__/InterviewMailService.test.ts`.
- **Statut** : _à remplir_

### 3.9 Booking / calendrier

- **Étapes** : réglages de disponibilité (`GET/PUT /api/booking/settings`) ; blocage de dates (`GET /api/booking/blocks`, `POST /api/booking/blocks`) sur une période `from`→`to` (un jour = `from` = `to`), portée « Moi » (`SELF`), « Mon secteur » (`SECTOR`, référence `S:<sector_id>`), « Tout le monde » (`ALL`) ou sélection manuelle (`USERS`, référence `U:<user_id>`) ; annulation d'une période : `POST /blocks/groups/:groupKey/release` (dérogation « pour moi ») ou `DELETE /blocks/groups/:groupKey` (pour tout le monde, auteur ou RESPONSABLE/ADMIN) — les routes mono-jour `POST /blocks/:id/release` et `DELETE /blocks/:id` restent supportées ; parcours public `/booking/:slug` → choisir créneau → renseigner prénom, nom, téléphone et email (les quatre sont obligatoires) → réserver ; calendrier interne.
- **Chaîne** : `GET /api/booking/public/:slug`, `/slots`, `POST /book` → `booking/service.ts` (créneaux retirés par `calendar_day_blocks`). Calendrier : `GET /api/calendar/users|events`, `POST /events`, `PATCH /events/:id`, `/events/:id/attendance`, `/events/:id/report`, `DELETE /events/:id` → `external/google/calendar.service.ts`. Calendriers liés : `GET /api/calendar/calendars` (calendriers du compte Google), `POST /api/calendar/sources` (lier), `DELETE /api/calendar/sources/:calendarId` (délier) ; les événements fusionnés portent `calendarId` (`primary` ou id du calendrier lié) et les écritures acceptent `?calendarId=` (calendrier lié modifiable, `owner`/`writer`), sinon 403 (non lié) / 409 (lecture seule). Réservation : `PUT /api/booking/settings` accepte `calendarId` (calendrier cible des rendez-vous réservés), et le lien public peut porter `?cal=<clé opaque>` (clé `share_key` du calendrier lié), sinon le calendrier configuré, sinon l'agenda principal.
- **Résultat attendu** : créneaux libres corrects ; un jour bloqué n'est jamais proposé (blocage « Moi » = mon agenda seul ; « Mon secteur » = les RH rattachés aux secteurs visés, adhésion résolue à la lecture ; « Tout le monde » = tous les RH ; sélection manuelle = les personnes cochées, restreintes à celles visibles dans `/api/calendar/users` ; un blocage collectif peut être dérogé « pour moi », jour par jour, et re-bloqué — seules les personnes réellement concernées peuvent se déroger) ; une période bloquée reste une seule entrée dans l'UI ; l'annulation d'une période ne touche que ce blocage (les autres blocages du même jour survivent) et n'est ouverte qu'à son auteur ou à un responsable ; l'auteur d'un blocage nominatif voit les noms des personnes ciblées, les autres ne voient qu'un nombre ; réécrire le blocage d'un autre RH est refusé (409) ; réservation crée l'event Google Calendar **marqué comme entretien** (nom/prénom/email de l'invité enregistrés sur le créneau : « Venu » ouvre la création de la fiche candidat pré-remplie, report et relance « pas venu » disponibles, KPI « entretien placé » crédité). Un entretien occupe son créneau pour **tous les RH partageant au moins un secteur** avec son propriétaire (créneau « Entretien » du calendrier, réservation publique ou créneau réservé par un candidat) : le créneau n'est plus proposé sur leur page de réservation, apparaît « pris » sur leur page de créneaux candidat et en gris/cadenas dans l'agenda interne (sans doublonner l'événement réel quand l'agenda de son propriétaire est affiché) ; la présence (venu / pas venu / reporté / décliné) y reste accessible à tout RH du secteur, en agissant sur l'événement d'origine du propriétaire — y compris quand son agenda n'est pas affiché ; poser un entretien qui chevauche celui d'un collègue du secteur est refusé (409), et supprimer/reporter l'entretien libère le créneau. Calendriers liés : un calendrier Google secondaire lié par l'utilisateur (même compte, y compris partagé avec une adresse alias) s'affiche en plus de l'agenda principal et, s'il accorde l'écriture, peut recevoir un créneau (choix à la création ; présence, déplacement et suppression visent le bon calendrier) ; un calendrier en lecture seule reste affiché mais refuse les écritures (409), un calendrier non lié est refusé (403). Un rendez-vous présent dans deux calendriers n'est affiché qu'une fois. La page de réservation dépose le rendez-vous sur le calendrier configuré (ou celui du lien `?cal=`), et les disponibilités tiennent compte de tous les calendriers liés. Recherche dans le calendrier RH par email **ou** nom/prénom de l'invité (champs optionnels à la création, absents des créneaux historiques → recherche email seule). KPI RH : un même email d'invité ne compte qu'une fois — seul son premier rendez-vous (par date de début) crédite « entretien placé » et la catégorie de présence (venu / pas venu / reporté / décliné). « Reporté » sur un entretien demande une nouvelle date/heure et déplace réellement le créneau (KPI du créneau suivent, « reporté » crédité au bucket de la nouvelle date). Un entretien réservé via le lien externe et matérialisé dans l'agenda (même en créneau « autre ») reste reconnu comme entretien via son créneau occupé : « Reporté » demande la nouvelle date au lieu de marquer directement, et répare le marquage « entretien » de l'événement.
- **External** : ⚠️ Google Calendar.
- **Test vitest** : `rest/calendar/__tests__/events.test.ts` (authz secteur), `rest/calendar/__tests__/attendee.test.ts` (création + nom/prénom, rétro-compatibilité), `rest/calendar/__tests__/kpi.test.ts` (dédoublonnage KPI par email, report d'un entretien), `rest/calendar/__tests__/sources.test.ts` (calendriers Google liés : liaison/déliaison, fusion et dédoublonnage `iCalUID`, calendriers liés privés, écritures routées vers le calendrier lié, refus non lié/lecture seule, occupation par calendrier, KPI multi-calendriers, clé `?cal=`, calendrier cible de réservation, prise en compte dans les disponibilités), `rest/booking/__tests__/dayBlocks.test.ts` (blocage de dates : période, secteurs, sélection manuelle, dérogation/annulation de groupe, authz), `rest/booking/__tests__/crossSector.test.ts` (créneau occupé par un entretien : blocage des RH du même secteur sur la page publique et dans l'agenda, 409 sur conflit, libération à la suppression, présence marquable par un RH du secteur et refusée hors secteur), `rest/external/__tests__/interviewFlow.test.ts` (créneau réservé par un candidat : marquage « pris » chez les RH du secteur), `rest/booking/__tests__/publicBook.test.ts` (identité obligatoire de l'invité), `rest/booking/__tests__/interview.test.ts` (une réservation est un entretien : marquage, identité de l'invité, KPI « placé » dédoublonné par email).
- **Statut** : _à remplir_

### 3.10 E-signature AB

- **Étapes** : envoi d'une invitation de signature → l'entreprise signe → réception du webhook → archivage Drive.
- **Chaîne** : chemin **actif = DocuSeal** (`abSignatureTemplate` `{{lien_signature}}`, `SignedAbProcessor` télécharge le doc signé puis l'upload sur Drive). Yousign présent en secours. Webhooks : `POST /api/webhooks/docuseal`, `POST /api/webhooks/yousign` (+ SSE `/api/webhooks/yousign/stream`), signatures vérifiées par `webhookSignature.ts`.
- **Résultat attendu** : (1) webhook signé accepté (bare-hex ou `sha256=`), signature manquante/fausse → 401 ; (2) statut AB passe à `SIGNE` ; doc archivé sur Drive.
- **External** : ⚠️ DocuSeal, Yousign, Drive.
- **Test vitest** : `graphql/needsAnalysis/__tests__/needsAnalysis.test.ts` (webhook Yousign → `SIGNE`), `rest/middleware/__tests__/webhookSignature.test.ts`.
- **Statut** : _à remplir_

### 3.11 Email / relance

- **Étapes** : envoi d'un email ou d'une relance (mail/téléphone), relance bulk sur un lot d'entreprises, consultation de l'historique.
- **Chaîne** : `POST /api/email/send` (rate-limited), `POST /api/email/draft` → `ExternalMailService` → Gmail. Relance : `POST /api/relance/send`, `GET /api/relance/response`, `POST /api/relance/company/bulk`, `/company/:id/mail`, `/company/:id/phone`, `GET /company/:id/history` → `BulkRelanceService`, `ContactLogService`. Logs de contact en MySQL.
- **Résultat attendu** : (1) requête invalide → 400 **sans appeler Gmail** ; (3) email envoyé ; log de contact persisté et relu via l'historique.
- **External** : ⚠️ Gmail.
- **Test vitest** : aucun direct (le pattern mock Gmail est documenté dans HOWTOTEST §9).
- **Statut** : _à remplir_

### 3.12 Classmarker (tests candidats)

- **Étapes** : génération de liens de quiz → le candidat passe le test → webhook résultat.
- **Chaîne** : `GET /api/classmarker/links`, SSE `/api/classmarker/classmarker/stream` ; webhook résultat `POST /api/webhooks/...` → vérifie la signature, génère le PDF de résultat, l'upload sur le Drive du candidat, met à jour `CandidateModel` (Mongo).
- **Résultat attendu** : (1) webhook signé accepté, JSON invalide → 400 ; (2) score + PDF rattachés au candidat.
- **External** : ⚠️ ClassMarker, Drive.
- **Test vitest** : `rest/middleware/__tests__/webhookSignature.test.ts` (garde classmarker).
- **Statut** : _à remplir_

### 3.12 bis Questionnaires internes (remplacement ClassMarker, #968)

- **Étapes** : (1) RH importe un JSON (`/rh/questionnaires` → « Importer JSON », exemples dans `Classmarker/questions/jsons/`) ou crée par blocs, puis « Tester » ; (2) active le questionnaire ; (3) depuis la fiche candidat, génère le lien + QR ; (4) le candidat passe le test sur `/test/:token` (QCM, vrai/faux, réponse libre) ; (5) le RH suit la progression en direct, puis télécharge le PDF (fiche, Résultats ou détail du passage).
- **Chaîne** : `POST /api/questionnaires` (validation `questionnaireValidation`) → `POST /:id/invitations` → `GET/POST /api/q/:token[/start|/answer]` (`QuestionnaireAttemptService`, correction `questionnaireScoring`) → `TestResultService.saveTestResult` (fiche `classmarker` + SSE + PDF Drive best-effort) ; `GET /api/questionnaires/attempts/:id/pdf` (PDF sans Drive).
- **Résultat attendu** : (1) import invalide → 400 avec la liste des erreurs ; (4) bonne réponse jamais envoyée avant validation, pas de retour arrière, lien lié au 1er appareil ; réponse libre juste malgré casse/espaces/ponctuation, fausse si accent manquant ; (5) score sur la fiche en direct, PDF téléchargeable même sans compte Google ; questionnaire verrouillé après le 1er vrai passage.
- **External** : ⚠️ Drive (optionnel : dépôt du PDF seulement).
- **Test vitest** : `rest/questionnaire/__tests__/questionnaire.test.ts`.
- **Statut** : _à remplir_

### 3.13 KPI commercial & RH

- **Étapes** : COMMERCIAL consulte son dashboard KPI ; RH consulte le rapport KPI.
- **Chaîne** : `GET /api/kpi/{users,years,live,activity,combined,overview,user/:id,summary,monthly,weekly}`, `POST /api/kpi`, `POST /api/kpi/import` → `KpiService`. RH : `GET /api/rh-kpi/{years,report}` → `RhKpiService`.
- **Résultat attendu** : agrégats corrects ; import CSV persiste les lignes.
- **External** : aucun.
- **Test vitest** : aucun (gap).
- **Statut** : _à remplir_

### 3.14 Peda / absences

- **Étapes** : PEDA configure le suivi (`GET/PUT/DELETE /api/peda/config*`) → lance une passe (`POST /api/peda/run`).
- **Chaîne** : `peda/controller.ts` → `PedaService`, `PedaDraftService` (lit Google Sheets, rédige des brouillons de relance d'absence). Schedulers en arrière-plan : `scheduler/pedaDraftScheduler.ts` + `immersionEndScheduler.ts` + `saNotificationScheduler.ts` (`setInterval`, démarrés dans `startServer`).
- **Résultat attendu** : brouillons générés à partir des absences ; adresses email normalisées correctement ; notif Peda à la déclaration d'une rupture et au premier passage d'une SA « En cours » / « En retard ».
- **External** : ⚠️ Google Sheets, Gmail.
- **Test vitest** : `services/__tests__/pedaDraftEmail.test.ts` (`normalizeEmail`), `services/__tests__/immersionEndNotification.test.ts`, `services/__tests__/saNotification.test.ts` (SA en cours/en retard + notif rupture), `graphql/peda/__tests__/rupture.test.ts` (déclaration + rapport mensuel), `graphql/peda/__tests__/alternant.test.ts`, `graphql/peda/__tests__/session.test.ts`. Exposition MCP : voir 3.17.
- **Statut** : _à remplir_

### 3.15 Notifications & Todos

- **Étapes** : réception de notifications temps réel ; création/consultation de todos.
- **Chaîne** : `GET /api/notifications`, `POST /read-all`, `/:id/read`, SSE `/api/notifications/stream` → `NotificationService`. GraphQL `/api/graphql/companies` — `myTodos`, `createTodo`, `changePassword`.
- **Résultat attendu** : SSE émet les notifs ; marquage lu persisté ; todos relus via `myTodos`.
- **External** : aucun.
- **Test vitest** : couverture partielle via `authBoundary.test.ts` (rejets SSE sans token/guest).
- **Statut** : _à remplir_

### 3.16 Admin utilisateurs

- **Étapes** : AD/GESTION → `/admin/utilisateurs` → créer un utilisateur (`RegisterPage`) → éditer un rôle/permission.
- **Chaîne** : `POST /api/auth/register`, `PATCH /api/auth/users/:id`, annuaire staff (`directory`).
- **Résultat attendu** : (1) mot de passe conforme à la politique exigé ; (2) user créé relu ; l'annuaire n'expose que `id/firstName/lastName/role/permission`, **jamais** emails/tokens/mots de passe.
- **External** : aucun.
- **Test vitest** : `rest/auth/__tests__/directory.test.ts`, `sensitive-fields.test.ts`.
- **Statut** : _à remplir_

### 3.17 MCP péda (lecture, RGPD)

- **Étapes** : client LLM authentifié (OAuth ou clé statique) → `POST /api/mcp` → outils `list_sessions`, `get_session`, `session_stats`, `list_sequences_overdue`, `list_sequences_upcoming`, `list_alternant_sequences`, `list_alternants`, `get_alternant`, `list_ruptures`, `rupture_stats`, `peda_kpi_overview`, `peda_draft_stats`.
- **Chaîne** : `mcp/tools/peda.ts` → `readTool` (scope, quota, `mcp_audit_log`) → services péda → `mcp/pedaExposure.ts` (consentement `ai_processing` via `candidate_id`, « Prénom N. », masquage k<`PEDA_MIN_GROUP`).
- **Résultat attendu** : alternants sans consentement ou sans candidat lié absents ; aucun email/téléphone/tuteur ; agrégats de 1 à 4 masqués sans déduction par soustraction ; notifications `peda`/`candidate` masquées.
- **External** : aucun.
- **Test vitest** : `mcp/__tests__/peda.test.ts`, `mcp/__tests__/pedaMasking.test.ts`.
- **Statut** : _à remplir_
---

## 4. Dépendances external & mode dégradé

Source : `back/src/external/*`, `back/src/config/env.ts`. Rappel : au démarrage, les seeds (modèles de mail) et les schedulers loggent leurs erreurs **sans être fatals** (`startServer`).

| External | Flux impactés | Si indisponible |
|---|---|---|
| **Google** (OAuth/Gmail/Drive/Sheets/Calendar) | 3.2, 3.3, 3.5, 3.6, 3.8, 3.9, 3.10, 3.11, 3.12, 3.14 | Blast radius maximal : login OAuth, tout mail, Drive, calendrier, Sheets tombent. App reste up. |
| **INSEE Sirene / géocodage** | 3.4 | Sourcing dégradé ; blacklist court-circuit reste OK. |
| **Ollama** (qwen2.5, docker) | 3.4 | Enrichissement sourcing indisponible. |
| **DDG + scraper** | 3.4 | Idem sourcing. |
| **Filiz** | Mapper candidat, `/api/filiz/*` | Diplômes/classes indisponibles. |
| **ClassMarker** | 3.12 | Liens/résultats de test indisponibles. Les questionnaires internes (3.12 bis) n'en dépendent pas. |
| **Yousign** | 3.10 (secours) | Chemin secondaire ; DocuSeal reste le chemin actif. |
| **DocuSeal** | 3.10 (actif) | Signature AB bloquée. |

---

## 5. Correspondance flux ↔ tests automatisés existants

### Suite E2E Playwright (front → back → DB)

Les 16 flux sont désormais automatisés bout-en-bout par une suite **Playwright** dans [`front/disciplina-front/e2e/`](front/disciplina-front/e2e/README.md) (un `*.spec.ts` par flux, nommé d'après ce document). Prérequis : `docker compose up` (le seed `database/mysql/mysql-seed-e2e.sql` provisionne un compte par rôle). Lancement : `npm run test:e2e` (ou `test:e2e:ci` pour exclure les tests taggés `@external`). Complète les tests component vitest ci-dessous, ne les remplace pas.

### Tests component vitest

Tests component vitest (`back/src/**/__tests__/`), lancés par `npx vitest run` (DBs Docker requises). Voir [`back/HOWTOTEST.md`](back/HOWTOTEST.md).

| Flux | Couvert par | Gap |
|---|---|---|
| 3.1 Auth | `cookieAuth`, `csrf`, `passwordPolicy`, `rateLimiter`, `sensitive-fields` | — |
| 3.2 Google OAuth | — | **oui** |
| 3.3 Candidats | `candidate/{query,mutation,history}`, `avatarMime` | Drive folder |
| 3.4 Sourcing | `searchBySiren` (blacklist) | **flux complet INSEE/Ollama** |
| 3.5 AB | `needsAnalysis` (partiel) | **PDF** |
| 3.6 Matching | `offers/{query,mutation}`, `MatchLinkService` | — |
| 3.7 Comparateur public | `signers` (token) | **flux HTTP** |
| 3.8 Entretiens | `external/interview` | — |
| 3.9 Booking/calendrier | — | **oui** |
| 3.10 E-signature | `needsAnalysis`, `webhookSignature` | — |
| 3.11 Email/relance | (pattern documenté) | **oui** |
| 3.12 Classmarker | `webhookSignature` (garde) | flux PDF/Drive |
| 3.12 bis Questionnaires internes | `questionnaire` (import, parcours complet, expiration, réponse libre, PDF, effacement) | dépôt Drive, SSE fiche |
| 3.13 KPI | — | **oui** |
| 3.14 Peda | `pedaDraftEmail`, `immersionEndNotification`, `saNotification`, `rupture`, `alternant`, `session` | flux `run` complet (drafts) |
| 3.17 MCP péda | `mcp/peda`, `mcp/pedaMasking` | — |
| 3.15 Notifs/Todos | `authBoundary` (SSE) | flux nominal |
| 3.16 Admin users | `directory`, `sensitive-fields` | — |

---

## 6. Améliorations proposées

1. **Endpoint `/health`** (readiness MySQL + Mongo) — absent aujourd'hui (`back/src/index.ts` n'expose ni `/health` ni `/ready`). Utile pour l'orchestration Docker et les scripts E2E. Faible coût, fort intérêt.
2. **Smoke test scriptable** — un script (Node/`fetch`) qui enchaîne : login → une requête sur chacun des 4 serveurs GraphQL → quelques endpoints REST clés. Réutilisable en CI post-déploiement pour valider la stack en < 30 s.
3. **Automatisation front E2E (Playwright)** — cibler `:5173` pour les parcours UI et publics non couverts par les tests component back (flux 3.7, 3.9, et les parcours navigateur de 3.1/3.3). Complète le back, ne le remplace pas.
4. **Combler les gaps [§5](#5-correspondance-flux--tests-automatisés-existants)** — prioriser des tests component (philosophie HOWTOTEST) pour sourcing complet, KPI, needs-analysis PDF, email/relance (avec mock Gmail au niveau `external/`).
