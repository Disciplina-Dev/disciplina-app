# MongoDB — human_ressources

The `human_ressources` database stores candidate profiles and company needs analyses for apprenticeship matching. Two collections: `candidates` (detailed candidate information, Titre Professionnel type, skills assessment, synthesis) and `needs_analysis` (the company needs analysis / *Analyse de Besoin* — replaces the former MySQL `needs_analysis` table, linked from `companies.ab_id`). Each AB carries its matching state per position in `offers[].matching` (this replaced the former standalone `jobs` collection).

---

## Collection: candidates

Stores complete candidate profiles including identity, education, support systems, background, skills assessment, and recruiter synthesis.

### Top-level fields

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| _id | string | yes | Auto-generated UUID |
| candidate_id | string | yes | Unique candidate identifier |
| tp_types | string[] | yes | enum: TitleProfessionalType (AD, CC, NTC, REM, CADGA; legacy SA), multi-select |
| identity | object | yes | Candidate personal information (see below) |
| status | string | yes | enum: CandidateStatus |
| formation_type | string | — | enum: VENTE, SECRETARIAT |
| training_site | string | — | enum: TrainingSite |
| immersion_agreement | bool | — | Whether candidate agreed to immersion period |
| desired_sectors | string[] | — | Sectors candidate is interested in |
| expected_company_skills | string[] | — | Skills candidate expects to develop |
| education | object | — | School level and justification (see below) |
| support | object | — | France Travail and Mission Locale enrollment (see below) |
| background | object | — | Previous training and professional experience (see below) |
| profile | object | — | Language skills, qualities, defects, digital skills (see below) |
| professional_projects | object | — | Career objectives and motivations (see below) |
| skills_assessment | array of objects | — | Competences and levels (see below) |
| job_info | object | — | Job preferences and availability (see below) |
| synthesis | object | — | Recruiter assessment and recommendations (see below) |
| pdf_link | string | — | Link to generated candidate PDF |
| cv_link | string | — | Link to the candidate's CV uploaded to Google Drive |
| drive_folder_id | string | — | Google Drive folder ID holding the candidate's documents |
| classmarker | object | — | Latest test result — ClassMarker or internal questionnaire, same shape (see below) |
| classmarker_history | array of objects | — | Every test result, oldest first (same shape as `classmarker`) |
| created_at | date | — | Candidate creation date (first interview date on CSV import) |

### Embedded object: identity

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| full_name | string | yes | Candidate full name |
| email | string | yes | Email address |
| phone | string | yes | Phone number |
| date_of_birth | date | — | Date of birth |
| place_of_birth | string | — | Birthplace |
| age | int | — | Current age |
| sex | string | — | enum: FILLE, GARCON |
| postal_code | string | — | Postal code |
| city | string | — | City name |
| driving_license_b | bool | — | Has category B driving license |
| has_vehicle | bool | — | Owns a personal vehicle |
| transport_means | string | — | How candidate commutes |
| psh_referral_request | bool | — | Person with disabilities support request |
| description | string | — | Free-text candidate summary (recruiter context for manual matching; text-indexed, used for candidatesPage search) |

### Embedded object: education

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| school_level | string | — | enum: SchoolLevel |
| justification | string | — | Explanation of education level |

### Embedded object: support

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| france_travail_registered | bool | — | Registered with France Travail (employment agency) |
| france_travail_agency | string | — | Which France Travail agency |
| mission_locale_registered | bool | — | Registered with Mission Locale (youth employment) |
| mission_locale_city | string | — | Which Mission Locale branch |

### Embedded object: background

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| last_diploma | string | — | Most recent diploma |
| previous_trainings | string | — | Previous trainings attended |
| professional_experiences | array of objects | — | Work history (see below) |

#### background.professional_experiences[] (array of objects)

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| position | string | — | Job title |
| duration | string | — | Length of employment |
| responsibilities | string | — | What candidate did |
| company | string | — | Company name |

### Embedded object: profile

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| french_level | int | — | French proficiency 1–10 |
| english_level | int | — | English proficiency 1–10 |
| other_languages | string[] | — | Other spoken languages |
| strengths_and_improvements | string | — | Personal assessment |
| qualities | string[] | — | Up to 3 positive qualities |
| defects | string[] | — | Up to 3 areas for improvement |
| digital_skills | string[] | — | Computer and software skills |
| ready_for_challenges | bool | — | Openness to challenges |
| hobbies | string | — | Personal interests |

### Embedded object: professional_projects

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| career_objectives | string | — | Long-term career goals |
| desired_skills | string | — | Skills candidate wants to learn |
| apprenticeship_motivation | string | — | Why choose this apprenticeship |
| training_expectations | string | — | What candidate expects from training |

### skills_assessment[] (array of objects)

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| competence | string | yes | Competence name (Titre Professionnel specific) |
| level | string | yes | enum: SkillLevel (A, ECA, NA, NE) |

### Embedded object: job_info

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| domain_motivation | string | — | Why interested in this domain |
| questions_concerns | string | — | Concerns or questions about the role |
| availability_date | date | — | When candidate can start |
| geographic_mobility | string[] | — | Preferred cities (enum: Localisation) |
| weekend_work | bool | — | Willing to work weekends |
| discovery_source | string | — | enum: DiscoverySource |
| job_search_platforms | string | — | Sites/plateformes où le candidat recherche et postule (optionnel) |

### Embedded object: synthesis

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| feasibility_conclusion | string | — | Recruiter assessment of feasibility |
| pathway_relevance | string | — | Whether path aligns with candidate goals |
| special_needs | string | — | Support needed for this candidate |
| pedagogical_recommendations | object | — | Recommended trainings (see below) |
| other_recommendations | string | — | Additional notes |
| location | string | — | Assessment location |
| date | date | — | Assessment date |
| recruiter_signature | string | — | Recruiter name |
| candidate_signature | string | — | Candidate name |

#### synthesis.pedagogical_recommendations

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| office_tools_reinforcement | bool | — | Train on Office/Excel/Word |
| written_communication_support | bool | — | Writing skills training |
| oral_confidence_development | bool | — | Speaking and presentation skills |
| time_management_support | bool | — | Time/organization coaching |
| professional_posture_work | bool | — | Professional behavior coaching |
| enhanced_company_immersion | bool | — | Extended immersion period |
| psh_specific_support | bool | — | Disability accommodations |
| individual_follow_up | bool | — | One-on-one mentoring |
| language_training | bool | — | French/English lessons |
| stress_management_follow_up | bool | — | Stress/anxiety support |

### Embedded object: classmarker

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| percentage | int | — | Score as percentage |
| points_scored | int | — | Points earned |
| points_available | int | — | Total possible points |
| passed | bool | — | Test passed/failed |
| test_name | string | — | Name of test |
| completed_at | date | — | When test was completed |
| duration | string | — | How long test took |
| questions | array | — | Per-question detail: `question_id`, `question_type` (`multiplechoice` / `freetext`), `question`, `options`, `correct_option`, `user_response`, `points_scored`, `points_available`, `result` |
| pdf_link | string | — | Result PDF uploaded to the candidate's Drive (absent if no Google account was connected) |
| source | `'classmarker'` \| `'internal'` | — | Absent on legacy ClassMarker results |
| questionnaire_id | string | — | Internal questionnaire only |
| attempt_id | string | — | Internal questionnaire only — links to `questionnaire_attempts` |
| tab_switch_count | int | — | Internal questionnaire only — informative, never sent to the MCP |

---

## Collection: needs_analysis

The company needs analysis (*Analyse de Besoin*, AB) filled by a commercial. Replaces the former MySQL `needs_analysis` table; `companies.ab_id` (MySQL) holds this document's `_id`.

### Top-level fields

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| _id | string | — | Application UUID (= `companies.ab_id`) |
| company_infos | object | — | Company data, enriched from the CRM `companies` row (see below) |
| saler_info | object | — | Commercial who created the AB (see below) |
| referents | object | — | Legal and recruitment referents (see below) |
| offers | array of objects | — | One entry per position to fill (see below) |
| recruitment_method | string | — | enum: RecruitmentMethod |
| immersion_period | string | — | enum: ImmersionPeriod |
| training_days | string | — | JSON string of per-day availability (not parsed) |
| signature_request_id | string | — | DocuSeal submission id (e-signature) |
| status | string | — | enum: NeedsAnalysisStatus |
| is_visible_in_matching | bool | — | Draft published to matching without signature (shown « Non envoyée », matched like unsigned) |
| last_active_at | date | — | Last transition to effective ACTIVE (creation, then reactivations) |
| created_at | date | — | Creation date |
| updated_at | date | — | Last update date |

### Embedded object: company_infos

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| id | int | — | `companies.id` (MySQL) |
| name | string | — | Company name |
| ape | string | — | APE code |
| idcc | string | — | IDCC collective agreement code |
| siret | string | — | SIRET |
| main_activity | string | — | Main activity |
| opco | string | — | enum: Opco |
| referral_source | string | — | enum: ReferralSource |
| sector | string | — | enum: CompanyRegion — regional zone, derived from the first position's communes |
| activities | string[] | — | Free-text business activities of the company |
| description | string | — | Company description |

### Embedded object: saler_info

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| id | int | — | `users.id` of the commercial |
| email | string | — | Commercial email |

### Embedded object: referents

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| is_same | bool | — | Whether recruitment referent is the legal referent |
| legal_referents | object | — | name, phone, email, function |
| recruitment_referents | object | — | name, phone, email, function |

### offers[] (array of objects)

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| id | string | — | Stable offer UUID — matching handle (replaces the former `jobs._id`) |
| localisation | string[] | — | Réunion communes (enum: Localisation) |
| tp_type | string | — | enum: TitleProfessionalType (derived from training_domain) |
| training_domain | string | — | enum: TrainingDomain |
| title | string | — | Job title |
| missions | string[] | — | Selected missions |
| description_missions | string[] | — | Detailed mission descriptions |
| other_description_missions | string | — | Free-text extra description |
| other_missions | string | — | Free-text extra missions |
| matching | object | — | Matching state for this offer (see below) — replaces the former `jobs` collection |
| criteria | object | — | Apprentice criteria for this position (see below) |

#### offers[].matching

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| status | string | — | enum: JobStatus (default NOT_MATCHED) — offer-level matching stage |
| candidates | array of objects | — | Unified candidate list: retained + proposed (see below) |
| interview_slots | string[] | — | Shared pool of interview slots (ISO datetimes) |
| interview_location | string | — | Default interview location |

#### offers[].matching.candidates[]

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| id | string | — | Candidate _id |
| full_name | string | — | Candidate name |
| age | int | — | Candidate age |
| sex | string | — | enum: Sex |
| city | string | — | enum: Localisation |
| email | string | — | Candidate email |
| phone | string | — | Candidate phone |
| status | string | — | enum: MatchedCandidateStatus (RETAINED once matched, OFFER_SEND once proposed) |
| description | string | — | Candidate description (proposal) |
| cv_webview | string | — | CV web view URL |
| answer | string | — | enum: ProposedCandidateAnswer — company's answer |
| comment | string | — | Company comment |
| interview_location | string | — | Interview location for this candidate |
| booked_interview_slot | string | — | Booked slot (ISO datetime) |
| interview_conclusion | string | — | enum: InterviewConclusion |
| immersion_start_date | string | — | Immersion start |
| immersion_end_date | string | — | Immersion end |
| immersion_location | string | — | Immersion location |
| immersion_conclusion | string | — | enum: ImmersionConclusion |

#### offers[].criteria

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| education_level | string | — | enum: EducationLevel |
| driving_license | bool | — | Category B license required |
| experience_required | bool | — | Professional experience required |
| training_domain | string | — | enum: TrainingDomain |
| age_min | int | — | Minimum age |
| age_max | int | — | Maximum age |
| soft_skills | string | — | Expected soft skills |
| schedule_options | object[] | — | Schedule slots: `{ day, start_hour, end_hour }` |
| conditions | string | — | Work conditions |
| additional_comments | string | — | Additional comments |

---

## Collection: kpis

Weekly/monthly KPI counter buckets. Replaces the former MySQL tables `commercial_kpi` and `rh_kpi` (merged via the `kind` discriminator, #513). One document per `(kind, user_id, dimension, year, month, week)` bucket; counters live in `metrics`, whose shape depends on `kind`.

### Top-level fields

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| _id | string | yes | Application UUID |
| kind | string | yes | enum: `commercial` or `rh` — discriminates `metrics` shape and which dimension field is set |
| user_id | int | — | `users.id` (MySQL). `null` = orphan legacy row from an Excel import whose user was deleted |
| year | int | yes | e.g. 2026 |
| month | int | yes | 1–12 |
| week | int | yes | 0 = monthly aggregate row (commercial), 1–53 = ISO week |
| site | string | — | enum: NORD, OUEST, SUD — set when `kind = commercial` |
| sector | string | — | Sector name — set when `kind = rh` (`''` = unknown/global) |
| user_name | string | — | Display snapshot written at upsert (commercial only); sole remaining trace of deleted users — kept by documented arbitrage (`DATA_CLASSIFICATION.md` §4.1) |
| metrics | object | — | Counters keyed by metric name (see below) |
| created_at | date | — | Creation date |
| updated_at | date | — | Last update date |

### metrics

Typed union on the application side:

- `kind: commercial` → `count_oui`, `count_oui_of`, `count_non`, `count_ne_repond_pas`, `count_a_reflechir`, `count_relance`, `total_appels`, `total_trie`, `nbre_ent_ferme`, `nbre_ent_ouvert`, `visites_terrain`
- `kind: rh` → `interviews_placed`, `interviews_attended`, `interviews_noshow`, `interviews_postponed`, `interviews_declined`, `immersions`, `contracts`, `ruptures`

All values are non-negative integers; unknown keys are ignored at read time (metrics may grow over time without schema change).

### Unique index

`{ kind, user_id, site, sector, year, month, week }` with `partialFilterExpression: { user_id: { $type: "number" } }` — bucket uniqueness for real users. The partial filter excludes orphan rows (`user_id: null`): MongoDB unique indexes, unlike MySQL, reject duplicate null keys, so orphans are kept out of the index to preserve the unlimited/distinct behavior of the former MySQL unique keys.

## Collection: sessions

Legacy : plus alimentée depuis que les sessions de la péda sont les promotions Filiz (`filiz_classes`, cf.
`SessionService`) — `alternants.session_id` porte désormais un `_id` de `filiz_classes`. Conservée pour
l'historique.

| Field | Type | Notes |
|-------|------|-------|
| `_id` | string | |
| `nom` | string | required, indexed |
| `filiere` | string \| null | |
| `jour_cours` | string \| null | |
| `date_debut`, `date_fin` | Date | required |
| `created_at`, `updated_at` | Date | |

## Collection: alternants

Péda domain. Fields stay snake_case (converted at resolver). Exposed through MCP only via `mcp/pedaExposure.ts` (consent via `candidate_id`).

| Field | Type | Notes |
|-------|------|-------|
| `_id` | string | |
| `first_name`, `last_name` | string | required |
| `session` | string | required (session name) |
| `session_id` | string \| null | indexed, links `filiz_classes` (promotion Filiz tenant lieu de session) |
| `email`, `phone` | string \| null | never exposed via MCP |
| `candidate_id` | string \| null | links `candidates`; drives `ai_processing` consent for MCP |
| `financeur` | string \| null | financeur de la formation (OPCO, Région, France Travail…), libellé libre ; affiché sur la feuille d'émargement et les exports d'assiduité — never exposed via MCP |
| `company` | object \| null | `name`, `address`, `mentor_name`, `start_date` (required), `end_date` |
| `linked_alternant_ids` | string[] | |
| `archived_at` | Date \| null | indexed |
| `archive_reason` | enum \| null | `rupture` \| `fin_formation`; `null` on archives older than the field is read as `rupture` |
| `created_at`, `updated_at` | Date | |

## Collection: alternant_sequences

SA (séquences d'accompagnement).

| Field | Type | Notes |
|-------|------|-------|
| `_id` | string | |
| `alternant_id` | string | required, indexed |
| `numero` | number | required |
| `prevue_le` | Date | required |
| `status` | enum | `pending` \| `done` \| `not_done` |
| `realisee_le` | Date \| null | set at manual validation |
| `contacts` | object | booleans `mentor`, `alternant`, `formateur` |
| `auto_generated` | boolean | |
| `soon_notified_at`, `late_notified_at` | Date \| null | scheduler dedup of « en cours » / « en retard » notifications |
| `archived_at` | Date \| null | indexed |
| `created_at`, `updated_at` | Date | |

## Collection: ruptures

| Field | Type | Notes |
|-------|------|-------|
| `_id` | string | |
| `alternant_id` | string | required, indexed |
| `date_rupture` | Date | required, indexed |
| `entreprise` | string \| null | |
| `motif` | enum | one of `RUPTURE_MOTIFS` (`types/rupture.types.ts`) |
| `detail` | string \| null | free text, never exposed via MCP |
| `poursuit_formation` | boolean | required |
| `created_at`, `updated_at` | Date | |

## Collection: formateurs

Annuaire des formateurs du Peda (#955). Une fiche par intervenant, partagée par toutes les séances ; le Peda peut la créer depuis la section « Formateurs » ou automatiquement à l'enregistrement d'une séance.

| Field | Type | Notes |
|-------|------|-------|
| `_id` | string | UUID |
| `name` | string | required — nom affiché (≤ 120 car.) |
| `email` | string | required, unique — normalisé en minuscules ; clé de rattachement des séances antérieures à l'annuaire |
| `phone` | string \| null | téléphone libre (≤ 40 car.) |
| `comment` | string \| null | commentaire libre du Peda (≤ 2 000 car.) |
| `user_id` | number \| null | `users.id` (MySQL) du compte de connexion rattaché (`JobRole.FORMATEUR`) ; `null` = fiche sans accès. Unicité tenue par `FormateurService.createAccount` (pas d'index unique : Mongo n'accepte qu'un seul `null` par index unique non sparse) |
| `drive_folder_id` | string \| null | dossier Drive personnel (`<Nom> (<email>)`) créé au premier dépôt sous le dossier parent configuré, et mémorisé pour éviter des appels Drive à chaque envoi ; `null` = pas encore résolu |
| `created_by` | number \| null | `users.id` (MySQL) de l'auteur de la création |
| `created_at`, `updated_at` | Date | |

`{ email: 1 }` — unique ; `{ name: 1 }` — tri de l'annuaire ; `{ user_id: 1 }` — résolution de l'espace formateur (`GET /api/formateur/me`).

## Collection: formateur_history

Journal d'une fiche formateur : **append-only**, une ligne par événement (création, modification, note Peda, gestion du compte de connexion). Aucune entrée n'est modifiée ni supprimée — le journal survit à la suppression de la fiche.

| Field | Type | Notes |
|-------|------|-------|
| `_id` | string | UUID |
| `formateur_id` | string | required, indexé avec `at` |
| `action` | enum | `formateur_created` \| `formateur_updated` \| `note` \| `formateur_deleted` \| `account_created` \| `account_password_reset` \| `account_deleted` \| `unavailability_created` \| `unavailability_deleted` \| `seance_forced` \| `document_uploaded` \| `document_deleted` |
| `changes` | array | diff des champs modifiés (`formateur_updated`) : `{ field: 'name' \| 'email' \| 'phone' \| 'comment', from, to }` ; vide pour une création, une note, une action de compte, d'indisponibilité ou de document |
| `note` | string \| null | texte libre d'une note Peda (≤ 2 000 car.) ; porte aussi le libellé d'une indisponibilité créée / retirée, d'un dépôt / retrait de document et le contournement `seance_forced` |
| `actor_id`, `actor_name` | number / string \| null | auteur de l'action (`users.id` + nom au moment de l'action) |
| `at` | Date | horodatage serveur |

`{ formateur_id: 1, at: -1 }` — la fiche lit le journal du plus récent au plus ancien (300 entrées max).

## Collection: formateur_availability

Indisponibilités déclarées par un formateur (#1084), depuis son espace (`/formateur/calendrier`) ou saisies par le Peda pour son compte. Journées entières, bornes **incluses** ; les plages peuvent se chevaucher, la lecture les fusionne. Le blocage d'affectation est serveur : une séance ne peut pas être créée — ni déplacée — sur un jour couvert, sauf contournement explicite du Peda, journalisé `seance_forced` dans `formateur_history`.

| Field | Type | Notes |
|-------|------|-------|
| `_id` | string | UUID |
| `formateur_id` | string | required — `formateurs._id` |
| `from_date` | string | required — premier jour indisponible, `YYYY-MM-DD` |
| `to_date` | string | required — dernier jour indisponible, `YYYY-MM-DD` (égal à `from_date` pour une journée) |
| `reason` | string \| null | motif libre (≤ 200 car.) |
| `created_by` | string | `formateur` (déclaration depuis l'espace) ou `users.id` du Peda (saisie pour le compte) |
| `created_at` | Date | horodatage serveur |

`{ formateur_id: 1, from_date: -1 }` et `{ formateur_id: 1, to_date: 1 }` — lecture d'une fiche et recherche de la plage couvrant une date (`from_date <= date <= to_date`). Aucun index unique : les chevauchements sont permis. La suppression d'une fiche formateur supprime ses indisponibilités (elles n'ont plus de sens), alors que son journal est conservé.

## Collection: formateur_documents

Documents déposés dans « Mes documents » (#1084, `AUDIT_FORMATEUR.md` §3.7). Le **contenu** n'est pas en base : il vit dans le Google Drive d'un compte staff (voir `formateur_drive_config`), dans un dossier `<Nom> (<email>)` créé sous le dossier parent configuré. Cette collection ne porte que les métadonnées, ce qui permet de lister sans appeler Drive, de connaître l'auteur du dépôt et de garder la trace côté journal. Aucun lien de partage Drive n'est créé : le téléchargement est proxifié par le backend.

| Field | Type | Notes |
|-------|------|-------|
| `_id` | string | UUID |
| `formateur_id` | string | required — `formateurs._id` |
| `name` | string | required — nom d'origine assaini (≤ 180 car.), extension comprise |
| `mime_type` | string | required — déduit de l'extension (liste blanche), jamais du type annoncé par le client |
| `size` | number | required — taille en octets, base du quota |
| `drive_file_id` | string | required — identifiant du fichier Drive |
| `drive_folder_id` | string | required — dossier Drive qui contient le fichier |
| `uploaded_by` | string | `formateur` (dépôt depuis l'espace) ou `peda` (dépôt pour son compte) |
| `uploaded_by_user_id` | number \| null | `users.id` du déposant quand il est staff, `null` pour un dépôt du formateur |
| `created_at` | Date | horodatage du dépôt |
| `deleted_at` | Date \| null | suppression logique : le document n'est plus listé ni téléchargeable ; le fichier est retiré du Drive au mieux |

`{ formateur_id: 1, created_at: -1 }` — liste d'un formateur, du plus récent au plus ancien ; `{ drive_file_id: 1 }` — retrouver un fichier. Les compteurs de quota (nombre et volume actifs) s'obtiennent par agrégation (`$match` sur `deleted_at: null` puis `$group`). La suppression d'une fiche formateur supprime les métadonnées ; les fichiers Drive ne sont pas purgés automatiquement.

## Collection: formateur_drive_config

Configuration du stockage des documents formateurs, **un document par région** (`_id = formateur_drive`), sur le modèle de `drive_folder_config` / `ab_drive_config`. La route staff `GET|PUT /api/peda/formateur-drive` permet de fixer les propriétaires et le dossier racine ; l'écran de paramétrage (`AUDIT_FORMATEUR.md` §3.8) reste à construire. Tant que la liste des propriétaires est vide, le premier compte staff connecté à Google (Peda, puis AD, puis Gestion) est utilisé.

| Field | Type | Notes |
|-------|------|-------|
| `_id` | string | `formateur_drive` (singleton par région) |
| `owner_user_ids` | number[] | `users.id` des comptes staff candidats au stockage, **dans l'ordre de préférence** ; les comptes sans jeton Google sont ignorés, et le suivant prend le relais si le jeton est révoqué |
| `root_folder_id` | string \| null | dossier parent dans lequel sont créés les dossiers des formateurs ; **aucun dossier par défaut** : `null` = non configuré, les dépôts sont refusés (503) |
| `updated_by` | number \| null | `users.id` du membre du staff qui a enregistré la configuration |
| `updated_at` | Date | dernière modification |

Aucun index secondaire : le document est lu par `_id`.

## Collection: seances

Émargement (#955). Une séance = une demi-journée ou journée de cours d'une promotion Filiz, avec ses horaires de cours (matin / après-midi, pause déjeuner exclue) et ses fenêtres de signature — deux notions distinctes depuis le lot 8 : les heures d'assiduité se calculent sur les horaires de cours, la signature reste bornée aux fenêtres.

| Field | Type | Notes |
|-------|------|-------|
| `_id` | string | |
| `session_id` | string | required, indexed — `_id` de `filiz_classes` |
| `session_nom` | string | required — snapshot du nom de la promotion à la création |
| `degree_title` | string \| null | snapshot de `Session.filiere` (titre pro Filiz) à la création, recalculé si la séance change de session : la feuille reste lisible si la promo est renommée |
| `module` | string \| null | module / séquence traités, libellé libre (≤ 120 car.) |
| `location` | string \| null | lieu précis (salle, adresse, lien visio), libellé libre (≤ 120 car.) — complète `site` + `mode` |
| `date` | string | required, `YYYY-MM-DD` (jour local du tenant), indexed |
| `start_time`, `end_time` | string | required, `HH:mm` — horaires globaux **dérivés** des horaires de cours (`morning_class_start` → `afternoon_class_end`, sinon `morning_class_end`) ; plus jamais saisis, ils servent aux listes, aux invitations et au PDF |
| `morning_class_start`, `morning_class_end` | string \| null | horaires de cours du matin, base des heures prévues / réalisées (lot 8) ; `null` sur les séances créées avant. Repli sur la fenêtre de signature du matin tant qu'ils sont absents |
| `afternoon_class_start`, `afternoon_class_end` | string \| null | horaires de cours de l'après-midi, pause déjeuner exclue (`morning_class_end` ≤ `afternoon_class_start`) ; `null` = séance sans après-midi. Repli sur la fenêtre de l'après-midi |
| `site` | string | required — `Nord` \| `Ouest` \| `Sud` \| `Annemasse` |
| `mode` | string | required — `salle` \| `distanciel` |
| `formateur_name`, `formateur_email` | string | required — snapshot au moment de la séance (la feuille reste lisible si l'annuaire change) |
| `formateur_id` | string \| null | `formateurs._id` de la fiche liée ; `null` sur les séances antérieures à l'annuaire, qui restent rattachées aux statistiques par `formateur_email` normalisé, et sur les séances déliées par la suppression d'une fiche (le rattachement par e-mail reprend alors la main). Indexé avec `date` |
| `morning_start`, `morning_end` | string | required — fenêtre de signature du matin, bornée à sa demi-journée de cours (`morning_class_start` ≤ `morning_start` < `morning_end` ≤ `morning_class_end`) |
| `afternoon_start`, `afternoon_end` | string \| null | fenêtre de signature de l'après-midi : mêmes bornes, et obligatoirement accompagnée des horaires de cours de l'après-midi (`null` = séance sans après-midi) |
| `timezone` | string | required — fuseau IANA du tenant au moment de la création |
| `token_secret` | string | required — sel du lien formateur/QR ; rotation = révocation |
| `invite_expires_at` | Date | required — fin du jour J + 7 jours (`EMARGEMENT_GRACE_DAYS`), en heure locale : le formateur peut régulariser après minuit ; un renvoi d'invitation par le Peda repousse l'échéance. Les alternants, eux, restent bornés par la fermeture de leur créneau |
| `validations.morning`, `validations.afternoon` | subdocument \| null | validation par demi-journée : `signed_at` (Date), `signed_by_name`, `source` (`formateur` \| `peda`), `signature_image` (tracé du formateur, `null` quand la demi-journée est régularisée par le Peda), `signed_ip`, `signed_user_agent`. Une demi-journée validée verrouille sa propre édition ; l'autre reste modifiable |
| `validated_by` | number \| null | `users.id` du Peda ayant validé une feuille à sa place (`null` si tout a été signé par le formateur) |
| `validation_note` | string \| null | motif obligatoire saisi par le Peda lors d'une validation de régularisation |
| `signed_at`, `signed_by_name`, `signature_image`, `signed_ip`, `signed_user_agent` | Date / string \| null | **legacy** — ancien stockage « feuille signée en un bloc » (antérieur au lot 4). Plus jamais écrit, relu en repli par `validationsOf` (les deux demi-journées sont alors considérées signées par le formateur) |
| `created_by` | number \| null | `users.id` (MySQL) |
| `created_at`, `updated_at` | Date | |

## Collection: emargements

Émargement (#955). Une ligne par alternant et par demi-journée ; la saisie met à jour la ligne existante, les colonnes `first_*` gardent la preuve de la première signature.

| Field | Type | Notes |
|-------|------|-------|
| `_id` | string | |
| `seance_id` | string | required, indexed |
| `alternant_id` | string | required |
| `first_name`, `last_name` | string | required — snapshot d'affichage |
| `half` | string | required — `morning` \| `afternoon` |
| `status` | string | required — `na` \| `present` \| `absent` \| `late` \| `left_early` |
| `status_time` | string \| null | `HH:mm` pour `late` / `left_early` |
| `signature_mode` | string | required — `qr` (alternant sur son téléphone) \| `manual` (saisie formateur) \| `handwritten` (alternant sur l'appareil du formateur) |
| `signature_image` | string \| null | data-URL PNG du tracé de l'alternant — renseigné par `qr` (tracé sur son téléphone) et par `handwritten` (tracé sur l'appareil du formateur) ; remplacé par toute nouvelle signature, effacé par un passage à `absent`/`na` ; conservé lors d'une simple correction de statut restant une présence |
| `signed_at` | Date | required — dernière saisie |
| `first_signed_at`, `first_signature_mode` | Date, string | required — première signature, jamais écrasée |
| `ip`, `user_agent` | string \| null | contexte de la première signature |
| `created_at`, `updated_at` | Date | |

### Unique index

`{ seance_id, alternant_id, half }` — une seule ligne par alternant et par demi-journée.

## Collection: emargement_history

Journal d'une feuille d'émargement (#955) : **append-only**, une ligne par événement. Contrairement à
`emargements` (écrasé à chaque correction), cette collection conserve qui a changé quoi, quand et depuis
quel appareil. Purge avec la séance (aucune modification ni suppression unitaire).

| Field | Type | Notes |
|-------|------|-------|
| `_id` | string | UUID |
| `seance_id` | string | required, indexed avec `at` |
| `alternant_id`, `alternant_name` | string \| null | alternant concerné (`null` pour un événement de feuille) ; nom figé au moment de l'événement |
| `half` | string \| null | `morning` \| `afternoon` (`null` pour la création de la feuille) |
| `action` | enum | `seance_created` \| `attendance_set` \| `attendance_signed` \| `qr_signed` \| `half_signed` \| `half_validated` |
| `from_status`, `to_status` | string \| null | statut avant / après (`null` = ligne inexistante ou événement sans statut) |
| `from_status_time`, `to_status_time` | string \| null | heure « en retard » / « parti en avance » avant / après |
| `source` | enum | `peda` \| `formateur` \| `alternant` \| `system` |
| `actor_name` | string \| null | nom de l'auteur (formateur, alternant, utilisateur Peda) |
| `note` | string \| null | motif de validation Peda le cas échéant |
| `ip`, `user_agent` | string \| null | contexte serveur de l'action (non exposé dans les DTO) |
| `at` | Date | horodatage serveur |

`{ seance_id: 1, at: -1 }` — le détail lit le journal du plus récent au plus ancien (300 entrées max).

## Collection: questionnaires

Internal tests replacing ClassMarker (#968). Per region (`getModels()`), nothing shared.

| Field | Type | Notes |
|-------|------|-------|
| `_id` | string | UUID |
| `title`, `description` | string | plain text only (HTML refused) |
| `tp_types` | string[] | targeted titles (`AD`, `CC`, `NTC`, `REM`, `CADGA`) |
| `duration_minutes` | number | 1–240, server-side timer |
| `pass_threshold` | number | %, default 50 — shown to staff only |
| `immediate_feedback`, `allow_skip`, `shuffle_choices` | boolean | |
| `questions[]` | object | `_id`, `type` (`single` / `multiple` / `true_false` / `text`), `text`, `points`, `choices[]` (`_id`, `text`, `correct`), `accepted_answers[]` (type `text` only) |
| `status` | enum | `draft` / `active` / `archived`, indexed |
| `version` | number | incremented on duplication |
| `locked` | boolean | true after the first real attempt — edit refused, duplicate instead |
| `created_by` | number | MySQL user id |
| `created_at`, `updated_at` | Date | |

## Collection: questionnaire_attempts

One document per link (candidate invitation or staff test run).

| Field | Type | Notes |
|-------|------|-------|
| `_id` | string | UUID |
| `questionnaire_id`, `questionnaire_version` | string, number | |
| `candidate_id` | string | absent on a test run |
| `invited_by` | number | MySQL user id |
| `token_hash` | string | SHA-256 of the link secret, unique — the secret itself is never stored |
| `expires_at` | Date | link validity before start |
| `purge_at` | Date | TTL index: an invitation never started is deleted at expiry; removed on start |
| `status` | enum | `invited` / `in_progress` / `completed` / `expired` / `cancelled` |
| `started_at`, `deadline`, `completed_at` | Date | `deadline` = start + duration (10 s network grace) |
| `current_index` | number | only the current question accepts an answer |
| `choice_order` | object | per-question choice order frozen at start (`shuffle_choices`) |
| `device_hash` | string | SHA-256 of the device cookie — link locked to the first device |
| `tab_switch_count` | number | informative |
| `is_test_run`, `identity_confirmed` | boolean | |
| `answers[]` | object | `question_id`, `choice_ids`, `text_answer` (type `text`), `skipped`, `correct`, `points`, `answered_at` |
| `score` | object | `percentage`, `points_scored`, `points_available`, `passed` |
| `created_at`, `updated_at` | Date | |

Indexes: `{questionnaire_id, created_at}`, `{candidate_id, created_at}`, `{status, created_at}`, TTL `{purge_at}`. Attempts are deleted with the candidate (right to erasure). On completion the result is copied into `candidates.classmarker` / `classmarker_history` with `source: 'internal'`.

## Enums reference

### MatchedCandidateStatus

| Value | Meaning |
|-------|---------|
| RETAINED | Candidate retained for the offer |
| OFFER_SEND | Offer email sent, awaiting response |
| ACCEPTED | Candidate accepted the offer |
| DECLINED | Candidate declined the offer |

### CandidateStatus

| Value | Meaning |
|-------|---------|
| SEEKING | Actively looking for apprenticeship |
| NOT_SEEKING | Not looking at this time |
| UNAVAILABLE | Temporarily unavailable until job_info.availability_date; auto-reverts to SEEKING once that date has passed |
| CANCELLED | Candidacy cancelled |
| MATCHED | Matched with a company |
| CONTRACT | Contract signed |
| IMMERSING | In immersion period |
| BANNED | Ineligible for support |

### TitleProfessionalType

| Value | Meaning |
|-------|---------|
| AD | Assistant de Direction |
| CC | Conseiller Commercial |
| NTC | Négociateur Technico-Commercial |
| REM | Responsable d'Exploitation Magasin |
| CADGA | Chargé d'accueil et de gestion administrative |
| SA | Legacy — former code for CADGA (Secrétaire Assistant) |

### SchoolLevel

| Value | Meaning |
|-------|---------|
| CAP_BEP_WITH_1Y_EXP | CAP/BEP + 1 year experience |
| PREMIERE_TERMINALE | First or final year of secondary |
| PREMIERE_TERMINALE_WITH_1Y_EXP | First/final year secondary + 1 year experience |
| BAC | Baccalauréat |
| BAC_WITH_1Y_EXP | Baccalauréat + 1 year experience |
| BAC_PLUS | Post-bac education |
| BAC_PLUS_2 | 2 years post-bac |
| BAC_PLUS_2_PLUS | 2+ years post-bac |
| BAC_PLUS_3_PLUS | 3+ years post-bac |

### TrainingSite

| Value | Meaning |
|-------|---------|
| NORD_SAINTE_MARIE | North campus at Sainte-Marie |
| OUEST_SAINT_PAUL | West campus at Saint-Paul |
| SUD_SAINT_PIERRE | South campus at Saint-Pierre |

### SkillLevel

| Value | Meaning |
|-------|---------|
| A | Acquired — competence mastered |
| ECA | In progress — competence developing |
| NA | Not applicable — competence not relevant |
| NE | Not evaluated — competence not assessed |

### DiscoverySource

| Value | Meaning |
|-------|---------|
| SOCIAL_MEDIA | Found through social media |
| FRANCE_TRAVAIL | Referred by France Travail |
| MISSION_LOCALE | Referred by Mission Locale |
| WORD_OF_MOUTH | Personal recommendation |
| KOANN | KOANN platform |
| OTHER | Other source |

### JobStatus

| Value | Meaning |
|-------|---------|
| NOT_MATCHED | No suitable candidates found |
| MATCHED | Candidates found and pending |
| CV_SEND | Candidates' CVs sent to company |
| IMMERSING | Candidate in immersion |
| CONTRACT | Contract signed |

### DesiredSex

| Value | Meaning |
|-------|---------|
| MIXTE | Open to any gender |
| FILLE | Prefer female |
| GARCON | Prefer male |

### Sector

| Value | Meaning |
|-------|---------|
| BOULANGERIE | Bakery |
| RESTAURATION | Hospitality/Catering |
| STATION | Gas station |
| PAP | Personal services |
| LIBRE_SERVICE | Retail/Self-service |
| TELEPHONIE | Telecommunications |
| AUTO | Automotive |
| COMMERCIAL | Commercial/Sales |
| BIJOUX | Jewelry |
| COSMETIQUE | Cosmetics |
| IMMOBILIER | Real estate |
| ASSURANCE | Insurance |
| ANIMAUX | Pet-related |
| SPORT | Sports |
| ENFANT | Childcare |
| PHARMACIE | Pharmacy |
| BAZAR | General merchandise |
| NONE | No specific sector |

### Localisation

| Value | Meaning |
|-------|---------|
| SAINT_DENIS | Commune in Réunion |
| SAINTE_MARIE | Commune in Réunion |
| SAINTE_SUZANNE | Commune in Réunion |
| SAINT_PAUL | Commune in Réunion |
| LA_POSSESSION | Commune in Réunion |
| LE_PORT | Commune in Réunion |
| TROIS_BASSINS | Commune in Réunion |
| SAINT_LEU | Commune in Réunion |
| SAINT_PIERRE | Commune in Réunion |
| CILAOS | Commune in Réunion |
| ETANG_SALE | Commune in Réunion |
| SAINT_LOUIS | Commune in Réunion |
| ENTRE_DEUX | Commune in Réunion |
| LES_AVIRONS | Commune in Réunion |
| LE_TAMPON | Commune in Réunion |
| SAINT_PHILLIPE | Commune in Réunion |
| SAINT_JOSEPH | Commune in Réunion |
| PETIT_ILE | Commune in Réunion |
| SAINTE_ROSE | Commune in Réunion |
| SAINT_BENOIT | Commune in Réunion |
| BRAS_PANON | Commune in Réunion |
| SAINT_ANDRE | Commune in Réunion |
| LA_PLAINE_DES_PALMISTES | Commune in Réunion |
| SALAZIE | Commune in Réunion |
| SAINTE_ANNE | Commune in Réunion |
| ANNEMASSE | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| AMBILLY | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| GAILLARD | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| VILLE_LA_GRAND | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| VETRAZ_MONTHOUX | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| ETREMBIERES | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| CRANVES_SALES | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| SAINT_CERGUES | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| JUVIGNY | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| BONNE | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| MACHILLY | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| DOUVAINE | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| VEIGY_FONCENEX | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| BONS_EN_CHABLAIS | Commune in Haute-Savoie (Annemasse — Genève / frontière + Chablais) |
| SCIEZ | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| THONON_LES_BAINS | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| EVIAN_LES_BAINS | Commune in Haute-Savoie (Annemasse — Genève / frontière) |
| SAINT_JULIEN_EN_GENEVOIS | Commune in Haute-Savoie (Annemasse — Saint-Julien / Genevois) |
| ARCHAMPS | Commune in Haute-Savoie (Annemasse — Saint-Julien / Genevois) |
| NEYDENS | Commune in Haute-Savoie (Annemasse — Saint-Julien / Genevois) |
| COLLONGES_SOUS_SALEVE | Commune in Haute-Savoie (Annemasse — Saint-Julien / Genevois) |
| PRESILLY | Commune in Haute-Savoie (Annemasse — Saint-Julien / Genevois) |
| BEAUMONT | Commune in Haute-Savoie (Annemasse — Saint-Julien / Genevois) |
| FEIGERES | Commune in Haute-Savoie (Annemasse — Saint-Julien / Genevois) |
| VIRY | Commune in Haute-Savoie (Annemasse — Saint-Julien / Genevois) |
| VALLEIRY | Commune in Haute-Savoie (Annemasse — Saint-Julien / Genevois) |
| VULBENS | Commune in Haute-Savoie (Annemasse — Saint-Julien / Genevois) |
| CHENEX | Commune in Haute-Savoie (Annemasse — Saint-Julien / Genevois) |
| REIGNIER_ESERY | Commune in Haute-Savoie (Annemasse — Arve) |
| ARENTHON | Commune in Haute-Savoie (Annemasse — Arve) |
| CONTAMINE_SUR_ARVE | Commune in Haute-Savoie (Annemasse — Arve) |
| BONNEVILLE | Commune in Haute-Savoie (Annemasse — Arve) |
| AYSE | Commune in Haute-Savoie (Annemasse — Arve) |
| MARIGNIER | Commune in Haute-Savoie (Annemasse — Arve) |
| VOUGY | Commune in Haute-Savoie (Annemasse — Arve) |
| CLUSES | Commune in Haute-Savoie (Annemasse — Arve) |
| SCIONZIER | Commune in Haute-Savoie (Annemasse — Arve) |
| MARNAZ | Commune in Haute-Savoie (Annemasse — Arve) |
| LA_ROCHE_SUR_FORON | Commune in Haute-Savoie (Annemasse — Faucigny / La Roche) |
| AMANCY | Commune in Haute-Savoie (Annemasse — Faucigny / La Roche) |
| SAINT_PIERRE_EN_FAUCIGNY | Commune in Haute-Savoie (Annemasse — Faucigny / La Roche) |
| ETAUX | Commune in Haute-Savoie (Annemasse — Faucigny / La Roche) |
| CORNIER | Commune in Haute-Savoie (Annemasse — Faucigny / La Roche) |
| PERS_JUSSY | Commune in Haute-Savoie (Annemasse — Faucigny / La Roche) |
| SCIENTRIER | Commune in Haute-Savoie (Annemasse — Faucigny / La Roche) |
| ARBUSIGNY | Commune in Haute-Savoie (Annemasse — Faucigny / La Roche) |
| ANNECY | Commune in Haute-Savoie (Annemasse — Annecy) |
| PRINGY | Commune in Haute-Savoie (Annemasse — Annecy) |
| EPAGNY_METZ_TESSY | Commune in Haute-Savoie (Annemasse — Annecy) |
| POISY | Commune in Haute-Savoie (Annemasse — Annecy) |
| MEYTHET | Commune in Haute-Savoie (Annemasse — Annecy) |
| SEYNOD | Commune in Haute-Savoie (Annemasse — Annecy) |
| CRAN_GEVRIER | Commune in Haute-Savoie (Annemasse — Annecy) |
| ARGONAY | Commune in Haute-Savoie (Annemasse — Annecy) |
| PERRIGNIER | Commune in Haute-Savoie (Annemasse — Chablais) |
| BOEGE | Commune in Haute-Savoie (Annemasse — Chablais) |
| FILLINGES | Commune in Haute-Savoie (Annemasse — Chablais) |
| VIUZ_EN_SALLAZ | Commune in Haute-Savoie (Annemasse — Chablais) |
| SAINT_JEOIRE | Commune in Haute-Savoie (Annemasse — Chablais) |

### Sex

| Value | Meaning |
|-------|---------|
| FILLE | Female |
| GARCON | Male |
| MIXTE | Any gender |

### CompanyRegion

| Value | Meaning |
|-------|---------|
| NORD | North zone |
| OUEST | West zone |
| SUD | South zone |

### Opco

| Value |
|-------|
| AKTO |
| ATLAS |
| AFDAS |
| CONSTRUCTYS |
| OCAPIAT |
| OPCO_2I |
| OPCO_EP |
| OPCO_MOBILITES |
| OPCO_SANTE |
| OPCOMMERCE |
| UNIFORMATION |

### ReferralSource

| Value |
|-------|
| KOANN |
| E2CR |
| FRANCE_TRAVAIL |
| TELEVISION_PUB |
| BOUCHE_A_OREILLE |
| MISSION_LOCALE |
| SALON |
| RSMA |
| RESEAUX_SOCIAUX |

### EducationLevel

| Value | Meaning |
|-------|---------|
| BAC | Baccalauréat |
| BAC_PLUS_2 | 2 years post-bac |
| BAC_PLUS_3 | 3 years post-bac |

### TrainingDomain

| Value | Meaning |
|-------|---------|
| SECRETARIAT | Secretariat / office |
| VENTE | Sales |

### RecruitmentMethod

| Value | Meaning |
|-------|---------|
| ALL_CV | Send all CVs |
| PRESELECTION | Pre-selected CVs |
| PRE_INTERVIEW | Pre-interviewed candidates |

### ImmersionPeriod

| Value | Meaning |
|-------|---------|
| OUI | Immersion period wanted |
| NON | No immersion period |
| A_DISCUTER | To be discussed |

### NeedsAnalysisStatus

| Value | Meaning |
|-------|---------|
| BROUILLON | Draft |
| EN_ATTENTE_SIGNATURE | Awaiting e-signature |
| SIGNE | Signed |
| EXPIRE | Expired |
