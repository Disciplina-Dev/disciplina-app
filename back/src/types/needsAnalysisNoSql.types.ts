import { Localisation } from './matching.types';
import { TitleProfessionalType } from './candidate.types';

export enum CompanyRegion {
    NORD = 'NORD',
    OUEST = 'OUEST',
    SUD = 'SUD',
    GENEVE_FRONTIERE = 'GENEVE_FRONTIERE',
    GENEVOIS = 'GENEVOIS',
    ARVE = 'ARVE',
    FAUCIGNY = 'FAUCIGNY',
    ANNECY = 'ANNECY',
    CHABLAIS = 'CHABLAIS',
}

export enum Opco {
    AKTO = 'AKTO',
    ATLAS = 'ATLAS',
    AFDAS = 'AFDAS',
    CONSTRUCTYS = 'CONSTRUCTYS',
    OCAPIAT = 'OCAPIAT',
    OPCO_2I = 'OPCO_2I',
    OPCO_EP = 'OPCO_EP',
    OPCO_MOBILITES = 'OPCO_MOBILITES',
    OPCO_SANTE = 'OPCO_SANTE',
    OPCOMMERCE = 'OPCOMMERCE',
    UNIFORMATION = 'UNIFORMATION',
}

export enum ReferralSource {
    KOANN = 'KOANN',
    E2CR = 'E2CR',
    FRANCE_TRAVAIL = 'FRANCE_TRAVAIL',
    TELEVISION_PUB = 'TELEVISION_PUB',
    BOUCHE_A_OREILLE = 'BOUCHE_A_OREILLE',
    MISSION_LOCALE = 'MISSION_LOCALE',
    SALON = 'SALON',
    RSMA = 'RSMA',
    RESEAUX_SOCIAUX = 'RESEAUX_SOCIAUX',
}

export enum EducationLevel {
    BAC = 'BAC',
    BAC_PLUS_2 = 'BAC_PLUS_2',
    BAC_PLUS_3 = 'BAC_PLUS_3',
}

export enum TrainingDomain {
    SECRETARIAT = 'SECRETARIAT',
    VENTE = 'VENTE',
}

export enum RecruitmentMethod {
    ALL_CV = 'ALL_CV',
    PRESELECTION = 'PRESELECTION',
    PRE_INTERVIEW = 'PRE_INTERVIEW',
}

export enum ImmersionPeriod {
    OUI = 'OUI',
    NON = 'NON',
    A_DISCUTER = 'A_DISCUTER',
}

export enum NeedsAnalysisStatus {
    BROUILLON = 'BROUILLON',
    EN_ATTENTE_SIGNATURE = 'EN_ATTENTE_SIGNATURE',
    SIGNE = 'SIGNE',
    EXPIRE = 'EXPIRE',
}

export enum AdministrationType {
    NON_RENSEIGNE = 'NON_RENSEIGNE',
    ADMINISTRATION_PUBLIQUE = 'ADMINISTRATION_PUBLIQUE',
    ADMINISTRATION_PRIVEE = 'ADMINISTRATION_PRIVEE',
}

// Pastille couleur du suivi entreprise (annuaire du tableau de bord RH).
// `null` (absent) = automatique : vert si immersion en cours, jaune si mandat
// signé, blanc par défaut. Une valeur posée fige la couleur manuellement.
export enum CompanyIndicator {
    WHITE = 'WHITE',
    YELLOW = 'YELLOW',
    GREEN = 'GREEN',
    ORANGE = 'ORANGE',
    RED = 'RED',
}

export interface CompanyInfos {
    id?: number;
    name?: string;
    ape?: string | null;
    idcc?: string | null;
    siret?: string;
    main_activity?: string | null;
    opco?: Opco | null;
    referral_source?: ReferralSource | null;
    sector?: CompanyRegion;
    activities?: string[];
    description?: string | null;
    postal_code?: string | null;
    commune?: string | null;
    /**
     * Adresse de réalisation du contrat (lieu où l'apprenti travaillera), saisie
     * facultativement dans l'AB. `null` → l'adresse du siège social fait foi.
     */
    contract_address?: string | null;
}

export interface SalerInfo {
    id?: number;
    email?: string;
}

export interface ReferentDetails {
    name?: string | null;
    phone?: string | null;
    email?: string | null;
    function?: string | null;
}

export interface Referents {
    is_same?: boolean;
    legal_referents?: ReferentDetails;
    recruitment_referents?: ReferentDetails;
}

// Créneau horaire d'un jour de travail du poste (optionnel, saisi par jour dans l'AB).
export interface ScheduleSlot {
    day?: string | null;
    start_hour?: string | null;
    end_hour?: string | null;
}

export interface OfferCriteria {
    education_level?: EducationLevel | null;
    driving_license?: boolean;
    has_vehicle?: boolean;
    experience_required?: boolean;
    training_domain?: TrainingDomain | null;
    age_min?: number | null;
    age_max?: number | null;
    desired_sex?: string | null;
    soft_skills?: string | null;
    schedule_options?: ScheduleSlot[];
    conditions?: string | null;
    additional_comments?: string | null;
}

// Titre professionnel visé par le poste, avec ses missions propres : un même poste
// peut relever de plusieurs TP (ex. CC ou NTC) dont les missions diffèrent.
export interface PositionTp {
    tp_type?: TitleProfessionalType | null;
    missions?: string[];
    description_missions?: string[];
    other_missions?: string | null;
    other_description_missions?: string | null;
}

// Poste demandé par l'AB (formulaire commercial). Contient uniquement la donnée de
// poste : le snapshot entreprise/référents/saler et l'état de matching ne vivent que
// dans la collection `offers`, créée au premier envoi en signature.
export interface Position {
    localisation?: Localisation[];
    desired_tp?: PositionTp[];
    training_domain?: TrainingDomain | null;
    job_role?: string | null;
    title?: string;
    count?: number;
    criteria?: OfferCriteria;
}

export interface NeedsAnalysis {
    _id?: string;
    company_infos?: CompanyInfos;
    saler_info?: SalerInfo;
    referents?: Referents;
    positions?: Position[];
    recruitment_method?: RecruitmentMethod;
    immersion_period?: ImmersionPeriod;
    training_days?: string;
    signature_request_id?: string | null;
    /** Date du dernier envoi en signature (mail « AB à signer ») → point de départ de la relance auto. */
    signature_sent_at?: Date | null;
    /** Lien DocuSeal de signature, conservé pour générer le bouton des relances. */
    signature_url?: string | null;
    /**
     * URL Drive du PDF d'AB archivé (copie non signée à l'envoi en signature,
     * remplacée par la copie signée une fois l'AB signée). Sert au bouton
     * « Ouvrir l'AB dans le Drive » ; absent des AB antérieures à ce champ
     * (résolu à la demande, cf. `AbDriveConfigService.resolveAbPdfLink`).
     */
    ab_drive_url?: string | null;
    /** Date de la dernière relance de signature envoyée automatiquement (null = jamais). */
    last_relance_at?: Date | null;
    /** Si vrai, la relance automatique de signature est désactivée (toggle commercial). */
    is_relance_disabled?: boolean;
    /**
     * Date de passage au statut SIGNE (webhook DocuSeal/Yousign).
     * Reste null pour les AB signées manuellement via `markSigned`.
     */
    signed_at?: Date | null;
    /**
     * Date du premier traitement complet « AB signée » (notifs in-app + mails
     * copie commerciale / entreprise). Garde d'idempotence : un rejeu du webhook
     * `submission.completed` (retry DocuSeal, double livraison) avec ce champ
     * renseigné ne doit ni réécrire sur le Drive ni renvoyer les mails.
     */
    signed_notification_sent_at?: Date | null;
    status?: NeedsAnalysisStatus;
    tags?: string[];
    /**
     * Statut d'onglet (liste matching RH) forcé manuellement. À défaut, le statut
     * est dérivé des offres (ACTIVE/ARCHIVED) ou du soft delete (INACTIVE).
     */
    ab_status?: 'ACTIVE' | 'ARCHIVED' | 'INACTIVE' | null;
    /**
     * Date du dernier passage au statut effectif ACTIVE (création puis chaque
     * réactivation après un passage en INACTIVE/ARCHIVED). Affichée dans
     * l'annuaire des entreprises du tableau de bord RH.
     */
    last_active_at?: Date | null;
    // Soft delete : une AB « supprimée » devient inactive (onglet Inactif) au lieu
    // d'être retirée — on conserve le document pour l'historique.
    is_deleted?: boolean;
    /**
     * Brouillon rendu visible dans le matching sans envoi en signature.
     * L'AB reste BROUILLON (affichée « Non envoyée ») mais ses offres de
     * matching sont créées : elle se comporte comme une AB non signée.
     */
    is_visible_in_matching?: boolean;
    /** Type d'administration de l'entreprise : publique, privée ou non renseigné (défaut rétrocompat). */
    administration_type?: AdministrationType | null;
    /**
     * Pastille couleur manuelle du suivi entreprise (annuaire RH).
     * `null`/absent = couleur automatique dérivée (immersion → vert,
     * mandat signé → jaune, sinon blanc).
     */
    company_indicator?: CompanyIndicator | null;
    /**
     * Suivi entreprise (annuaire RH, tableau de bord) : références libres
     * « France Travail » et « KOANN », éditables inline. `null`/vide = non renseigné.
     */
    france_travail?: string | null;
    koann?: string | null;
    created_at?: Date;
    updated_at?: Date;
}

// Forme d'écriture (mutation GraphQL) : les FK relationnelles (companyID/userID)
// et les champs référent/entreprise restent plats côté input — le mapper les
// replie dans company_infos/referents. `positions` correspond 1:1 à PositionInput.
export interface NeedsAnalysisWriteInput {
    id?: string;
    companyID?: number;
    userID?: number;
    legalRepFunction?: string | null;
    recruitmentResponsibleName?: string | null;
    recruitmentResponsiblePhone?: string | null;
    recruitmentResponsibleEmail?: string | null;
    recruitmentResponsibleFunction?: string | null;
    companySectors?: string[];
    companyDescription?: string | null;
    opco?: Opco | null;
    referralSource?: ReferralSource | null;
    postalCode?: string | null;
    commune?: string | null;
    /** Adresse de réalisation du contrat (facultative). `null` = siège social. */
    contractAddress?: string | null;
    administrationType?: AdministrationType | null;
    positions?: Position[];
    recruitmentMethod?: RecruitmentMethod;
    immersionPeriod?: ImmersionPeriod;
    trainingDays?: string;
    yousignSignatureRequestID?: string | null;
    status?: NeedsAnalysisStatus;
    tags?: string[];
    createdAt?: string;
    /** Rend le brouillon visible dans le matching (offres créées, statut BROUILLON conservé). */
    isVisibleInMatching?: boolean;
}
