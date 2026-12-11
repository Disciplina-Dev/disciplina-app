# Changelog

Ce fichier retrace les évolutions de l'application Disciplina, version par version.
Il est mis à jour **manuellement**, à chaque fusion de branche sur `main`.

> ⚠️ **Synchronisation** : l'application lit une copie de ce fichier dans
> `front/disciplina-front/src/content/CHANGELOG.md`. À chaque modification,
> penser à reporter les changements dans cette copie avant de déployer le front.

## Conventions

Le format s'inspire de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/).

- Une section par version : `## [x.y.z] - AAAA-MM-JJ`, précédée d'une section
  `## [Unreleased]` qui regroupe les changements en attente de déploiement.
- Les changements sont répartis en catégories :
  - `### Added` — nouvelles fonctionnalités.
  - `### Changed` — modifications de l'existant.
  - `### Deprecated` — fonctionnalités appelées à disparaître.
  - `### Fixed` — corrections de bugs.
  - `### Security` — correctifs de sécurité.
- Versionnement sémantique `major.minor.patch` :
  - **Major** : changement cassant (suppression ou rupture de comportement d'une
    fonctionnalité, changement d'API).
  - **Minor** : nouvelle fonctionnalité rétrocompatible.
  - **Patch** : correction de bug.
- À chaque déploiement : renommer `## [Unreleased]` en `## [x.y.z] - AAAA-MM-JJ`
  (incrément selon les règles ci-dessus), puis ouvrir une nouvelle section
  `## [Unreleased]` vide.

## [Unreleased]

### Added

- Espace formateur (#1084) — « Mes documents » : le formateur dispose d'un nouvel onglet `/formateur/documents` pour déposer ses fichiers (PDF, Word, Excel, PowerPoint, OpenDocument, texte et images, 20 Mo maximum, 200 documents et 500 Mo par intervenant) et les retrouver plus tard. Les fichiers sont écrits dans le Drive d'un compte du service pédagogique, dans un dossier `<Nom> (<email>)` créé sous le dossier parent configuré par le service pédagogique — aucun dossier n'est créé à la racine du Drive tant que ce parent n'est pas défini ; **aucun lien de partage n'est créé**, le téléchargement passe par le backend, authentifié par la session du formateur (type MIME figé au dépôt, servi en pièce jointe). Les métadonnées (nom, type, taille, auteur, date) vivent en base : la liste s'affiche sans appel Drive et chaque dépôt ou retrait alimente le journal de la fiche. Une suppression est logique et retire le fichier du Drive ; un jeton Google révoqué fait basculer le stockage sur le propriétaire suivant, et une indisponibilité du dépôt renvoie un message actionnable au formateur (`503 drive_unavailable`). Côté Peda, la page `/peda/parametres/drive-formateurs` (entrée « Dossiers Drive ») permet de désigner le dossier parent et les comptes de stockage, dans l'ordre de bascule, avec leur état de connexion Google ; sans dossier parent configuré, aucun dossier n'est créé à la racine du Drive.
- Espace formateur (#1084) — planning et indisponibilités : le formateur dispose désormais d'un calendrier mensuel (`/formateur/calendrier`) affichant ses séances et ses jours indisponibles ; il peut marquer une journée (ou une plage) comme indisponible avec un motif facultatif, et retirer une déclaration. Le blocage est **serveur** : une séance ne peut plus être créée ni déplacée sur un jour déclaré indisponible (`409 unavailable`), ce que le sélecteur de formateur du Peda signale avant l'envoi ; le Peda peut toutefois contourner explicitement la règle (urgence, remplacement), et le contournement est journalisé `seance_forced` sur la fiche avec sa date et son auteur. Une séance déjà planifiée reste modifiable (heure, lieu) même si l'indisponibilité est déclarée après coup.
- Émargement des séances (#955) : le Peda crée une séance (session, date/heures, site Nord/Ouest/Sud/Annemasse, salle ou distanciel, fenêtres de signature matin et après-midi) et invite le formateur par e-mail ; la page formateur `/emargement/formateur/:token` liste les alternants avec un statut par demi-journée (N/A, présent, absent, en retard ou parti en avance avec l'heure), affiche le QR code de signature et permet de signer la feuille (signature manuscrite + certification) ; les alternants confirment leur présence sur `/emargement/sign/:token` en saisissant leur e-mail et en traçant leur signature sur leur téléphone, avec horodatage serveur, IP et appareil enregistrés. QR bloqué hors fenêtre (le formateur, lui, peut toujours corriger), lien formateur valable jusqu'à 7 jours après la séance, et feuille verrouillée après signature.
- Émargement (#955) — fenêtres et validité des liens : les créneaux de signature sont désormais bornés aux horaires de la séance (ouverture au plus tôt au début, fermeture au plus tard à la fin, refus serveur `400`) et la signature des alternants se ferme à la fin de son créneau, indépendamment de la fin de la séance ; le lien formateur reste utilisable 7 jours après le jour J (`invite_expires_at` = fin du jour J + 7, en heure locale), donc une régularisation reste possible après minuit, sans rouvrir le QR des alternants ; renvoyer l'invitation depuis le Peda prolonge cette validité.
- Émargement (#955) — signature de secours de l'alternant : quand un alternant ne peut pas scanner le QR (téléphone cassé ou déchargé), le formateur ouvre un pad de signature sur son propre appareil et l'alternant trace à la main ; le tracé (mode `handwritten`), l'horodatage serveur et l'appareil du formateur sont conservés comme preuve, visibles sur la page formateur et sur la feuille Peda, et effacés si l'alternant signe finalement par QR ou si la ligne repasse à « absent ».
- Émargement (#955) — signature de l'apprenant à chaque passage : la confirmation de présence par QR exige désormais un tracé de signature sur le téléphone (comme le repli tracé chez le formateur) ; le tracé, l'horodatage, l'IP et l'appareil sont conservés sur la feuille et affichés aux deux écrans, prêts à être repris dans les exports PDF/CSV à venir.
- Émargement (#955) — données d'en-tête de la feuille : les pages publiques (lien formateur, QR alternant) portent l'identité de l'organisme (logo + nom « Disciplina »), le titre professionnel préparé est figé sur la séance depuis la filière Filiz (et recalculé si la séance change de session), le module / séquence et le lieu précis sont saisissables à la création d'une séance, et le financeur (OPCO, Région, France Travail…) se renseigne en texte libre sur la fiche alternant ; titre pro, module, lieu et financeur s'affichent sur la feuille d'émargement.
- Émargement (#955) — signature par demi-journée : le formateur signe le matin après la fermeture du créneau du matin, l'après-midi après le sien, avec une signature manuscrite par demi-journée (au lieu d'une signature globale de la journée) ; signer avant la fermeture du créneau est refusé (`409 window`), et chaque demi-journée signée est verrouillée séparément — l'autre reste modifiable et signable.
- Émargement (#955) — suivi des feuilles non validées : chaque feuille porte désormais un statut (en cours, à valider, anomalie, validée) affiché dans la liste et le détail ; la liste se filtre par statut et une alerte signale le nombre de feuilles en anomalie (lien formateur expiré à J+7 avec au moins une demi-journée non signée) ; le service pédagogique peut valider lui-même une feuille que le formateur ne signera pas, avec un motif obligatoire qui trace l'auteur, la date et la raison — les demi-journées non signées sont alors marquées « validées par le service pédagogique », sans tracé de signature.
- Émargement (#955) — historique des feuilles : chaque création, changement de statut, signature (QR ou tracée chez le formateur) et validation de demi-journée est désormais journalisé dans un historique append-only (auteur, date, statut avant → après, heure, IP et appareil) ; le journal s'affiche en bas de la feuille côté Peda, une réécriture identique n'ajoute pas d'entrée, une modification refusée n'y figure pas, et l'historique est supprimé avec la séance.
- Émargement (#955) — exports et justificatifs : la feuille d’une séance s’exporte en PDF (tableau des présences avec les signatures des alternants, blocs de signature du formateur et de validation du service pédagogique) ; les présences et les heures s’exportent en CSV (BOM UTF-8, séparateur `;`) ou en classeur Excel à deux feuilles (détail par alternant × demi-journée + synthèse heures prévues / réalisées), pour une séance, une session ou une période ; le journal d’audit s’exporte en CSV (horodatage, action, auteur, statut avant → après, motif) ; chaque alternant peut recevoir une attestation d’assiduité PDF sur une période et la session un récapitulatif d’assiduité par groupe. Trois chartes d’impression sont proposées au moment de l’export (Disciplina, Région Réunion, FSE+) ; les heures réalisées sont calculées sur les horaires de cours de la séance (présent = demi-journée entière, retard = heure d’arrivée → fin, départ anticipé = début → heure de départ, absent = 0).
- Émargement (#955) — assiduité rattachée aux alternants : les feuilles d'émargement alimentent désormais un tableau de bord d'assiduité (page `/peda/assiduite` et bandeau du tableau de bord) — taux, heures prévues et réalisées, absences, par alternant, par groupe (session), par site et sur une période — plus la fiche d'assiduité d'un alternant (synthèse + détail séance par séance) reprise sur sa fiche et dans l'attestation PDF ; les demi-journées fermées sans statut saisi sont comptées à part (« non renseignées ») au lieu d'être prises pour des absences.
- Émargement (#955) — feuilles incomplètes et archivage : la liste des émargements signale et filtre les feuilles auxquelles il manque des statuts sur un créneau fermé (compteur par demi-journée) ; chaque feuille affiche la situation de l'alternant (actif, rupture qui poursuit la formation, sortie) avec sa date d'effet ; un alternant archivé disparaît des séances postérieures à sa sortie, et les exports de présences peuvent l'inclure pour un historique (`includeArchived`) avec une colonne « Situation ».
- Formateurs (#955) — annuaire du Peda : une section « Formateurs » (`/peda/formateurs`) liste les intervenants avec leur nombre de séances, leurs heures de cours planifiées (pause déjeuner exclue) et leurs sessions ; la fiche d'un formateur regroupe ses coordonnées (nom et e-mail obligatoires, téléphone et commentaire facultatifs), ses statistiques, l'historique de ses séances (avec lien vers chaque feuille d'émargement) et un journal append-only des saisies — création, modifications champ par champ avec valeur avant → après, et notes libres du Peda. À la création ou à la modification d'une séance, le formateur se choisit désormais dans l'annuaire (recherche par nom ou e-mail) ; un nom / e-mail inconnu crée automatiquement la fiche, et les séances antérieures à l'annuaire restent rattachées par e-mail normalisé.
- Questionnaires internes (#968), remplaçants de ClassMarker : éditeur par blocs (QCM 1 ou plusieurs réponses, vrai/faux, réponse libre corrigée automatiquement), import/export JSON, mode « Tester », verrouillage après le 1er passage + duplication en v2 ; lien unique + QR depuis la fiche candidat, page candidat `/test/:token` (une question par page, chrono serveur, pas de retour arrière, lien lié au 1er appareil), suivi en direct sur la fiche ; résultats filtrables (export CSV, détail réponse par réponse) et téléchargement direct du PDF des résultats, sans compte Google. Questionnaires ClassMarker repris dans `Classmarker/questions/jsons/`.
- Tableau de bord RH (#1036) : le KPI « En immersion » est cliquable et ouvre la liste complète des candidats en immersion (candidat, entreprise d'accueil, début, fin, n° de convention, échéance), comme « En contrat ».
- Espace formateur (#1185) — comptes d'intervenants : depuis la fiche d'un formateur (`/peda/formateurs/:id`), le Peda crée, réinitialise ou retire l'accès avec un mot de passe (12 caractères minimum, majuscule, minuscule, chiffre) ; le formateur se connecte par la page d'accueil comme le reste du staff et arrive sur `/formateur`, qui affiche sa prochaine séance (aujourd'hui inclus, fuseau du tenant) et ses compteurs de séances à venir et passées. Le compte porte un rôle `FORMATEUR` dédié : il n'apparaît ni dans l'administration des utilisateurs ni dans l'annuaire, et son jeton est refusé (403) sur toutes les routes internes comme sur les serveurs GraphQL et MCP. Réinitialiser le mot de passe déconnecte les appareils déjà ouverts ; retirer l'accès désactive le compte sans toucher à la fiche ; supprimer la fiche désactive le compte, délie les séances (le rattachement par e-mail reprend la main) et conserve le journal des saisies.

### Changed

- Comptes formateurs (#1185) : `users.email` étant unique et la suppression d'un compte étant un soft delete, recréer un compte sur une adresse déjà portée par un compte supprimé réactive désormais cette ligne (nouvelle identité, nouveau mot de passe) au lieu d'échouer sur la contrainte ; les formateurs sont exclus de `/api/auth/users`, `/api/auth/directory` et de l'annuaire MCP.
- Émargement (#955) — suppression d'une séance toujours possible : le bouton « Supprimer » n'est plus
  grisé sur une feuille validée et le serveur accepte la suppression (`emargements` et journal
  compris) ; une confirmation spécifique rappelle que statuts, signatures et historique seront
  définitivement perdus. La modification d'une feuille validée, elle, reste verrouillée.
- Émargement (#955) — heures d'assiduité sur les horaires de cours : une séance porte désormais ses horaires de cours (matin début/fin, après-midi début/fin) au lieu d'un simple début/fin, ce qui exclut la pause déjeuner des heures prévues et réalisées — « présent » compte la demi-journée entière, « en retard » de l'heure d'arrivée à la fin, « parti en avance » du début à l'heure de départ. Les créneaux de signature restent inchangés, mais sont désormais bornés à la demi-journée de cours correspondante ; les séances créées avant conservent leurs heures actuelles (repli sur les créneaux) jusqu'à leur prochaine modification. Les horaires globaux affichés (listes, invitations, PDF) sont dérivés de ces quatre horaires.
- Résultats de test (#968) : la logique du webhook ClassMarker est extraite dans `TestResultService` ; les résultats internes sont écrits au même format (`candidate.classmarker` / `classmarker_history`, `source: 'internal'`), donc fiche, gate, PDF et MCP sont inchangés. ClassMarker reste branché pendant la transition.
- Horaires d'immersion (#1035) : chaque jour activé peut porter deux plages facultatives (matin et après-midi) pour deux shifts le même jour ; toutes les heures restent optionnelles, une fin de matinée ou un début d'après-midi absents ne bloquent pas l'enregistrement, et les créneaux continus existants sont relus sans migration.
- Annuaire entreprises du tableau de bord RH (#1043) : une ligne par offre — une entreprise portant plusieurs offres apparaît désormais plusieurs fois, avec une colonne « Offre » (statut) et l'historique propre à chaque offre. La liste charge maintenant toutes les analyses de besoins en arrière-plan, ce qui fait réapparaître les entreprises actives anciennes (offres « CV envoyé », « Matché », « En contrat ») qui sortaient de la fenêtre des 500 premières lignes.

### Fixed

- Sessions alternants : le changement de session d'un alternant (fiche alternant, et création avec une session choisie) échouait systématiquement avec « Session introuvable » depuis que les sessions de la péda sont les promotions Filiz ; l'assignation valide désormais la classe Filiz, met à jour le libellé de session et fait apparaître l'alternant dans le groupe (page session, émargement, MCP).

### Security

- Questionnaires internes (#968) : jeton de lien de 256 bits stocké haché, bonnes réponses jamais envoyées au navigateur avant validation, route publique limitée en débit ; RGPD : passages supprimés avec le candidat, invitation jamais commencée purgée à expiration, `tab_switch_count` jamais transmis au MCP.

## [1.5.0] - 2026-10-21

### Added

- MCP RGPD (#915) : consentement `ai_processing` appliqué aux outils candidats/offres, DTO minimisés, journal d'accès `mcp_audit_log`, quotas par utilisateur, clé statique `MCP_STATIC_KEY_ENABLED` désactivée en production par défaut, `MCP_JWT_SECRET` distinct, purge OAuth/audit planifiée.
- MCP péda (#930) : 12 outils lecture seule (sessions, SA, alternants « Prénom N. », ruptures, KPI) minimisés RGPD ; `contactsComplete` sur les SA en retard / à venir.
- Agenda des SA (#957) : les séquences d'accompagnement (SA) sont synchronisées sur l'agenda Google de chaque Peda connecté (événement journée entière tagué) ; vue « Calendrier » à côté de la liste des SA, réconciliation Google → app à l'ouverture de la liste comme du calendrier (et via « Synchroniser ») : déplacer un événement Google replanifie la SA, et la date d'une SA est aussi modifiable depuis la fiche alternant.
- Publication d'un brouillon d'AB dans le matching (#918) : option « visible dans le matching » sur la modale AB (affichée « Non envoyée »), champ `isVisibleInMatching` et mutation `setNeedsAnalysisMatchingVisibility` ; les offres sont créées/supprimées sans envoi en signature, sans doublon au premier envoi.
- Jour de formation sur le dashboard péda (#919) : affiché pour les SA en retard et à venir (recherche incluse), avec repli silencieux si la session est indisponible.
- Suivi entreprise dans l'annuaire RH (#926) : colonnes éditables « France Travail » et « KOANN » (`updateNeedsAnalysisTracking`) et correction manuelle de la date d'activation (`updateNeedsAnalysisActivationDate`).
- Sourcing multi-critères des entreprises (#951) : recherche via l'API `recherche-entreprises.api.gouv.fr` (commune, département, région, dirigeant, état, activité, catégorie, effectif) en complément de SIRENE, avec pagination et limitation de débit.
- Planning le week-end (#953) : samedi et dimanche disponibles dans les horaires du poste (AB) et d'immersion (fiche et liste candidats).

### Changed

- MCP péda (#930) : `peda_kpi_overview.alternants` renommé `alternantsSnapshot` (instantané à ce jour, non filtré par année) ; un effectif nul n'est plus masqué ; `alternantsSnapshot` n'est plus masqué (déjà exposé par `list_alternants`) ; `list_sequences_overdue` / `list_sequences_upcoming` excluent les SA postérieures à la fin de contrat.
- Authentification Google par tenant (#883) : second client OAuth dédié à Annemasse (`GOOGLE_ANNEMASSE_*`) avec repli sur le client historique quand il n'est pas configuré.
- Renommage du TP « SA » en « CADGA » (#995) : « Chargé d'accueil et de gestion administrative » dans les enums GraphQL/TS, les dossiers Drive, les PDF et le front ; les fiches et configurations portant encore « SA » restent lues (`normalizeTpCode`, `expandTpFilter`).
- Entretiens AB (#1000) : les utilisateurs de rôle `GESTION` rejoignent les RH et les `is_interviewer` dans la liste des intervieweurs.

### Fixed

- Modale de changelog (#994) : rendue via un portail sur `document.body` pour un centrage et un alignement corrects.
- Création rapide de candidat (#998) : le ou les TP sont désormais obligatoires (plus de `CC` par défaut), ce qui évite le mauvais routage du dossier Drive.

### Security

- MCP péda (#930) : masquage complémentaire des agrégats (une cellule `<5` isolée n'est plus déductible par soustraction du total). La cellule masquée par complément est étiquetée `masqué` (jamais `<5` sur une valeur ≥ 5).
- Péda (#932) : noms, e-mails et destinataires des élèves retirés des logs (redaction pino, plus de `details` dans le log de fin de run) ; `peda_draft_history.recipient` anonymisé après 365 jours (la `dedup_key` est conservée).
- Péda (#932) : recherche alternants/sessions échappée (plus d'injection de regex / ReDoS Mongo), terme plafonné à 100 caractères.

## [1.4.0] - 2026-10-09

### Added

- Espace Peda alternance (#878, #882) : pages `ListeAlternants`/`FicheAlternant` (modale de création, modale entreprise, timeline de séquences), service `AlternantService` et schémas Mongo `alternant`/`alternant-sequence`.
- Dashboard de suivi SA (#876, #884) : `DashboardPeda` avec compteurs et listes de suivi.
- Sessions d'alternance (#877, #885) : modèle `Session` + pages `ListeSessions`/`FicheSession` (`SessionFormModal`), liaison alternant↔session.
- Ruptures (#879, #886) : modèle/service `Rupture`, page `Ruptures` et `RuptureModal` sur la fiche alternant.
- Archivage alternants/SA (#881, #887) : flags `archived`, onglet archive et règles d'archivage à la clôture rupture/session.
- Notifications SA en retard/à venir et rupture déclarée (#890, #893) : `SaNotificationService` + scheduler dédié, intégration à la cloche de notifications.
- Éditeur de templates mail enrichi (#747) : couleurs texte/surlignage (picker libre + presets), tailles en px, bouton CTA, images pleine largeur non déformées, barre de séparation personnalisable (couleur, épaisseur, largeur, alignement), thèmes prédéfinis, largeur mail 600 px, sanitisation HTML côté serveur (`sanitizeMailHtml`) et aperçu in-app aligné sur l'éditeur.
- Thème clair/sombre, toasts globaux et sidebar repliable/épinglable (#551) : `themeStore` + `ThemeToggle`, `toastStore` + `Toaster`, `sidebarStore` + `CollapsibleSidebar`/`SpaceSwitcher`/`AppFooter`.
- Fuseaux horaires par tenant (#801, #802) : `TENANT_TIMEZONE` central (back, via ALS) + `lib/timezone.ts` (front), `GET /:signature/profile.timezone`, Annemasse sur `Europe/Paris` au lieu d'`Indian/Reunion`.
- Compteurs et historique complet des relances (#855, #860) : schéma/repo/contrôleur back et refonte de `Relance.tsx`.
- Période d'essai candidat (#898, #906) : date de fin calculée (`trialPeriod.ts`), saisie dans `ContractModal`, modale d'alerte sur le dashboard RH.
- Champs immersion enrichis (#900, #910) : n° de convention, horaires et entreprise dans la modale immersion.
- Garde d'âge min-max sur les AB (#908, #911) : `NeedsAnalysisModal` bloque la sauvegarde hors tranche d'âge du candidat.
- Indicateur couleur entreprise sur le dashboard RH (#907, #912) : vert/orange/rouge/gris dans la modale entreprise (GraphQL `needsAnalysis`).
- Orientation des candidats en échec de test (#902, #913) : choix de redirection et mail d'orientation (`testFailureOrientation`, `MailTemplateService`).
- Nouveaux statuts d'entretien du calendrier (#896, #904) : propagés aux KPI (`RhKpiPanel`).
- Colonnes de la modale entreprise RH et filtre des entrées d'historique manuelles (#899, #909).
- CC sur le mail d'envoi aux entreprises (#826, #829) : `SendToCompanyModal`, MIME Gmail et resolver GraphQL `offers`.
- Groupes de communes dans les filtres candidats (#830, #831) : Nord/Est/Ouest/Sud + Hors Réunion.
- Communes (#765, #805) et secteurs (#832, #835) d'Annemasse : référentiels, matching, offres, AB et KPI.
- Nouveaux outils MCP (#875, #880) : `list_offer_history`, `list_users`, `list_company_conflicts`, exposition de `lastRelanceAt`/`signedAt` des AB.
- Script de suppression de liste SIRET en prod (`scripts/delete_companies.py`) et addendum `HOWTODEPLOY.md` (#777).
- Dependabot npm + actions GitHub (#769, #770).
- Bouton d'affichage du NIR (requête GraphQL `unmaskSSN`) et CGU Disciplina (#523, #537).

### Changed

- Refonte UI/UX du front (#551) : couleurs de marque (boutons primaires, nav active), chrome glass, `Tabs`/`SegmentedControl` coulissants, nouvelle librairie `Button`/`Card`/`Badge`/`Select`/`Tooltip`/`Spinner`/`EmptyState`/`PageHeader`/`Logo`, barre de recherche candidat, barre d'actions relance sticky, layouts refactorés (~150 fichiers).
- Visuel peda (#889, #891) : réorganisation des onglets, couleurs SA en retard/à venir, bouton rupture.
- Couleurs des entrées calendrier simplifiées et centralisées (#897, #905).
- Page de proposition externe en grille (#901, #914) et boutons « candidat suivant » plus visibles (#781, #783).
- Boutons de clôture des liens externes en remplacement du délai d'expiration (#854, #857).
- Message d'aide au survol pour le choix de région sur la page de connexion (#780, #784).
- Nettoyage des scripts : 19 scripts obsolètes supprimés (imports/migrations ponctuels), `delete_companies.py` conservé (#778, #785).
- Audit des dépendances front/back (#764, #768) et audit des écarts multi-tenant Annemasse (`AUDIT_MULTITENANT.md`, #799, #800).

### Fixed

- CSP de la route OAuth (flux consentement/popup) (#762, #763).
- Note de test notée sur 10 au lieu de 20 (#766, #771).
- Spam de mails à la signature d'AB : déduplication/throttle du webhook YouSign (#779, #782).
- Spam notif/mail/sauvegarde sur les AB brouillon : flag `needsAnalysis` + garde d'archivage Drive (#774, #776).
- Recherche SIRET : dispatch SIREN vs SIRET vers le contrôleur sourcing (#804, #806).
- MIME Nginx pour PDF.js (`.mjs`/wasm) en prod (#807, #808).
- Compatibilité Safari de PDF.js (`readableStreamAsyncIterator`) (#825, #827).
- PDF invalides : plus de crash de route (`PdfRenderBoundary` + fallback téléchargement), upload rejeté sans magic bytes `%PDF-` (400) (#841, #848).
- Appel « non » + relance comptés 2 KPI (#828, #833).
- Effacement du champ de recherche persisté (`usePersistedListView`) (#834, #836).
- Lieu de formation Annemasse (formulaire, fiche, questionnaire AB) (#852, #853).
- Mappers région/zone/secteur des offres côté back (#856, #858).
- Secteur de réunion Annemasse (migration MySQL + calendrier) (#839, #844).
- Lieux de poste Annemasse/Réunion séparés sur la modale AB (#837, #838).
- Mentions légales : placeholders remplacés par le contenu final (#778, #785).
- Filtre des types TP candidats (#499, #538).

### Security

- Masquage du NIR dans les outils MCP candidats et resserrement du scrub des clés sensibles (#875, #880).

## [1.3.0] - 2026-09-18

### Added

- Socle multi-tenant Annemasse (#709, #716) : second tenant avec bases MySQL/Mongo dédiées, routage backend par région du JWT (`db/tenant.ts`, `mongo/tenant.ts`), OAuth Google, webhooks ClassMarker/YouSign, SSE et schedulers régionalisés. Correctifs d'écarts (#717, #718), script de migration `migrate-multi-tenant.py`, jeu de données de test `seed_annemasse_test_data.py` et documentation de déploiement (#730, #731).
- Sélection de la région au login et badge de région permanent (#724) : choix du tenant (Réunion/Annemasse) dans le formulaire de connexion (mémorisé en `localStorage`), badge visible dans les cinq espaces, `/portail` redirige vers `/login`.
- Authentification OAuth du serveur MCP et RBAC par outil (#712, #723) : consentement par compte CRM (email/mot de passe/région), tokens délimités par région, chaque outil MCP scopé en miroir des guards GraphQL, `list_notifications` restreint à l'utilisateur courant.
- Liste des entreprises actives sur le dashboard RH (#739, #744) : champ `lastActiveAt` alimenté par les AB et les offres.
- Envoi des PDF au commercial à la signature d'une AB (#713, #746) : `SignedAbProcessor` et le contrôleur YouSign transmettent les documents signés par mail.
- Encadré « déjà envoyé » sur la fiche candidat (#748, #751) : `CandidateSentCompaniesCallout` liste les entreprises déjà destinataires du profil.
- Question optionnelle sur les plateformes de recherche d'emploi (#755, #756) : champ `job_search_platforms` sur la fiche candidat (formulaires, questionnaire AB, PDF).
- Seuils de validation des tests par TP (#738, #740) : moyenne minimale de 10 pour CC, 12 pour NTC/REM/AD/SA (`testGateThreshold`), création rapide de candidat (`CandidateQuickCreateModal`).
- Redirection Drive sur les AB signées depuis le matching (#700, #701).
- Statut « Non renseigné » pour le In-Contract candidat (#698, #699) : `ContractModal`/`JobSearchModal`.
- Champ de recherche dans le calendrier (#706, #707).
- Secteur d'activité multi-sélection pour les entreprises (#710, #719) : `CreateEditModal`, fiche entreprise et filtres du portefeuille.
- Notification à la bascule d'un candidat vers `in_contract` (#711, #720).
- Interface de gestion des accès externes (#692) : pilotage des liens `/external/*`.
- Scripts de déploiement/rollback (`scripts/deploy.sh`, `scripts/rollback.sh`) et guide `HOWTODEPLOY.md` (#730, #731, #734, #736).

### Changed

- Liens externes sans code d'accès (#715, #757) : suppression de la génération/exigence de code (`ExternalAccessService`, `MatchAccessService`), contrôleurs et garde simplifiés.
- Mentions légales : placeholders remplacés par le contenu final (#742, #743).
- Nommage « Catalogue » pour la sauvegarde Drive et l'envoi mail des PDF d'AB signées (#745, #749).
- Historique du matching : entrées automatiques et manuelles distinguées, avec filtre (#753, #754).

### Fixed

- Comptage KPI des entretiens candidat issus de l'import CV externe (#704, #705).
- Anomalie MCP sur les offres (#737, #741) : filtrage via `OfferRepository`/`OfferService`.

## [1.2.0] - 2026-09-14

### Added

- Garde de consentement RGPD (`services/consentGuard.ts`, #639) : vérification du consentement candidat avant génération de résumé IA (`AI_PROCESSING`), affichage/partage d'avatar (`PHOTO_PROCESSING`) et partage avec les entreprises (`DATA_SHARING` — Filiz, matching CV/liste). Mode `warn` transitoire avec log, filtrage silencieux pour la liste externe.
- Champs de planning sur les offres et l'analyse de besoin (#605) : horaires hebdomadaires persistés (Mongo `needsAnalysis`/`matching`), saisis dans `NeedsAnalysisModal`/`JobSearchModal`, injectés dans le mail d'offre au candidat et le PDF AB.
- Regroupement des tâches identiques (#628) : `TodoGroupRepository` + `TodoService` groupent les tâches partageant le même intitulé, `GroupSelector` côté front, migrations MySQL associées.
- Recherche candidat améliorée (#611) : index texte MongoDB v2 avec tokenisation et normalisation, refonte de `CandidateRepository` pour une recherche plus pertinente.
- Politique d'application compacte dans la sidebar (#524) : composant `LegalLinks` et constantes `legalLinks.ts` affichés dans `AdminLayout`, `CommercialLayout`, `EntrepriseLayout`, `PedaLayout` et `RHLayout`.
- Statuts de conclusion d'entretien (#627) : nouveaux statuts de résultat d'entretien sur les offres, `InterviewConclusionModal` mis à jour.
- Suppression d'entreprise avec modale de confirmation et notification (#664) : `DeleteCompanyModal`, `SirenGroupCard`/`EntrepriseCard` et `portefeuilleStore`.
- Suppression d'utilisateur en soft delete (#662) : colonnes `is_deleted`/`deleted_at` sur `users`, `UserDeletionService` et `DeleteUserModal` côté admin, conservation des références KPI/candidats/entreprises.
- Filtre global des entreprises (#626) : `FilterPanel`/`statusConfig` et `companyMapper` permettent de filtrer l'ensemble du portefeuille.
- Unification des KPI dans MongoDB (#513) : collection unique `kpis` (`kind: commercial|rh`), `KpiRepository`/`RhKpiRepository` Mongo, migration automatique au boot (`legacyKpiImport.ts`, `scripts/migrate-kpi-to-mongo.ts`), suppression des DDL MySQL associées.
- Tag « Véhicule » (`hasVehicle`) sur candidat et AB (#671) : champ conditionnel candidat/AB, affiché dans `CandidateFormModal`, `ABDetailModal`/`ABDetailContent` et le PDF.
- Toggle d'activation des relances par AB (#681) : champ `shouldRelance` (`needsAnalysis.schema`, `NeedsAnalysisService`, `ABDetailModal` + hooks/queries `useUpdateShouldRelance`).
- Bouton « Voir l'AB » sur les pages de matching (#725) : `AbHeader` et `JobDetailsSection` dans `Matching.tsx` (`/rh/matching?needsAnalysis=…`), `NeedsAnalysisCard` (liste `/rh/matching`) et `MatchedJobsList` (fiche candidat) ouvrent `ABDetailModal` pour consulter l'analyse de besoin sans quitter le contexte matching.

### Changed

- Contenu du mail d'offre au candidat ajusté (#603) : ajustements mineurs dans `Matching.tsx`.
- Mails externes : en-tête `Reply-To: noreply@disciplina.re` ajouté à tous les envois Gmail (`mime.builder.ts`, `no-reply.ts`, #601) ; `From` Gmail conservé.
- KPI : bascule MySQL → MongoDB avec bump atomique via pipeline `$replaceWith` + clamp `$max`, noms résolus via `UserRepository.findByIds` (#513).
- Rework complet des accès externes (#514) : flux unifiés profil matché / réservation d'entretien / import CV sous `/external/*`. Les anciens liens `/public/*` déjà envoyés par email redirigent automatiquement vers le nouveau flux. Le code d'accès est désormais envoyé par email au chargement de la page (et plus dans l'email d'invitation), le lien de réservation d'entretien s'affiche sous forme de bouton « Choisir mon créneau ». Tables `interview_access`, `match_link` et `external_link` consolidées dans `external_access`.
- `ABDetailModal` : rendu via `createPortal` sur `document.body` et dimensions élargies (`max-w-3xl`, `max-h-[88vh]`, `items-center justify-center`) pour garantir un affichage centré et lisible même depuis la vue matching détaillée.

### Fixed

- Vérifications des créneaux indisponibles du calendrier (#598) : `InterviewAccessService` et `flow.test.ts`.
- Planning AB : tests et corrections du schedule (#644).
- Case à cocher de consentement RGPD (#654) : `candidate.mapper.ts`.
- Erreurs pré-existantes de lint/tests/e2e (#656).
- Filtrage par secteur dans le matching (#670) : correction `CandidateService`/`OfferService` + utilitaire `zone.ts`.
- Offres inactives exclues de la recherche d'offres côté candidat (#672) : `OfferRepository`/`CandidateService`.
- Affichage du recruteur même si e-mail/téléphone identique au représentant (#678) : `OfferService`/`needsAnalysis.mapper` et `CompanyInfoModal`/`Matching.tsx`.
- Fuseau horaire des entretiens sur la page de matching (#676) : `InterviewProposalForm`, `InterviewSlotPicker`, `Matching.tsx`.
- Placement des boutons (chevauchement) (#681).
- Hooks pré-commit contournables corrigés (#658) : `skip hooks` ne bypass plus les vérifications.
- Filtres de statut des accès externes (#514) : `ExternalAccessRepository.findAllFiltered` utilisait `IN (?)` avec un tableau, non développé par `pool.execute()` (prepared statements) — le statut arrivait comme un littéral unique et chaque onglet renvoyait un résultat vide. Placeholders énumérés `IN (?, ?, …)` pour les filtres `statuses` et `types`.
- Modal de détail d'AB tronquée/mal centrée depuis une page de matching sélectionnée (#725) : `ABDetailModal` tronquée par le layout `backdrop-blur`/`overflow` du matching (affichage à moitié hors écran en haut) ; corrigé par portail pleine-page, centrage `items-center justify-center` et hauteur `max-h-[88vh]` avec scroll interne.

## [1.1.0] - 2026-08-20

### Added

- Consentement RGPD à la création d'une fiche candidat : 4 cases à cocher
  distinctes (traitement des données — obligatoire, partage avec les
  entreprises partenaires, traitement par IA locale pour le résumé de profil,
  stockage de la photo/avatar). Objectif : établir une base légale explicite
  pour la collecte des données du candidat, dès la création de sa fiche et non
  plus seulement via la signature en fin de document.
- Script de rétro-consentement (`back/scripts/migrate-candidate-consentments.ts`)
  pour les fiches candidat créées avant l'introduction de ce champ.
- Notification lors de la signature d'une AB (alternance bout en main).
- Logique de secteur appliquée au back-end (KPI, calendrier).
- Champ et filtre « genre » pour les candidats.
- Indicateur « a un CV » et option « ne pas envoyer » dans la modale de
  proposition.
- Sauvegarde automatique des bases de données.
- Les AB signées sont rangées dans des sous-dossiers pour faciliter le tri.
- Les tâches peuvent être assignées à d'autres utilisateurs (avec notification
  lors de l'assignation).
- Boutons « venu / pas venu » pour les événements créés hors de l'application
  (KPI).
- Nouveaux champs de recherche de candidats (téléphone, e-mail).
- Filtre de statut « sans emploi » appliqué au matching.
- À l'assignation d'un contrat, toute entreprise peut être recherchée, sans
  restriction de TP.
- Recherche d'entreprise insensible à la casse.

### Changed

- Le statut des AB (`AB_STATUS`) est désormais un champ persistant, modifiable
  manuellement.
- Les AB signées donnent la priorité aux comptes « rechargeables », avec repli
  sur un autre commercial connecté.
- Refonte du remplacement des variables dans les templates de mail (plus de
  templates utilisent des variables).
- Expiration des liens de matching portée de 24 h à 72 h.
- Amélioration du prompt de génération de description IA.

### Fixed

- Sanitisation des filtres persistés (`persistedListView`).
- Les AB sont enregistrées dans le drive de leur secteur, au lieu de celui du
  commercial.
- Exclusion des secteurs d'activité personnalisés sur les AB ; le matching
  recherche désormais aussi hors de ces secteurs.
- Correction de la logique de calcul du chiffre d'affaires (MySQL).
- Migration et chiffrement du SSN (NIR) en production.
- Nettoyage du tag immersion après un changement de statut.
- Correction de la logique de quarantaine.

### Security

- Correctif CSRF Apollo.
- Validation renforcée du webhook Docuseal (schéma/HMAC invalide).

## [1.0.0] - 2026-08-05

### Added

- Espace légal public : pages CGU (interne, candidat, entreprise), mentions
  légales, politique de confidentialité, politique cookies et bannière de
  consentement.
- Automatisation de la signature des relances (PDF signé ajouté aux modèles de
  relance).
- Filtre TP réglable sur les modales d'ajout de candidats.
- Chiffrement du NIR (numéro de sécurité sociale) des candidats au repos.
- Badge « Responsable » visible dans la navigation des espaces.

### Changed

- Le changement de statut de contrat d'un candidat est désormais synchronisé
  depuis la liste des candidats vers les offres.
- Refonte des mails de relance.

### Fixed

- Accès « Responsable » cassé rétabli sur certains espaces.
- Correctifs de sécurité (champ NIR, surfaces d'exposition).