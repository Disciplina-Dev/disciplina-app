import { query as queryDefault } from './connection';
import { logger } from '../../external/logger';
import { TENANT_TIMEZONE } from '../../config/tenant';
import { migrateSectors } from './sectorsMigration';
import { encryptToken, isEncryptedToken } from '../../external/crypto/token-cipher';

type QueryFn = <T>(sql: string, params?: unknown[]) => Promise<T>;

interface ColumnSpec {
    table: string;
    column: string;
    definition: string;
}

/**
 * Columns that must exist for the current code to work. mysql-init.sql only
 * runs on a fresh volume, so live databases (local Docker volumes, production)
 * are caught up here at boot. Append new entries when the schema evolves.
 */
const REQUIRED_COLUMNS: ColumnSpec[] = [
    { table: 'companies', column: 'relance_date', definition: 'DATE DEFAULT NULL' },
    { table: 'companies', column: 'relance_type', definition: 'TINYINT DEFAULT NULL' },
    { table: 'companies', column: 'relance_template_id', definition: 'VARCHAR(64) DEFAULT NULL' },
    { table: 'companies', column: 'relance_channel', definition: "ENUM('PHONE', 'MAIL') DEFAULT NULL" },
    { table: 'companies', column: 'created_at', definition: 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP' },
    // Booking: modèle de mail de confirmation choisi par l'hôte (copié depuis ses modèles RH).
    { table: 'booking_settings', column: 'confirmation_subject', definition: 'VARCHAR(255) DEFAULT NULL' },
    { table: 'booking_settings', column: 'confirmation_body', definition: 'TEXT DEFAULT NULL' },
    // Booking: modèle de mail de proposition d'entretien (lien de réservation envoyé au candidat).
    { table: 'booking_settings', column: 'proposition_subject', definition: 'VARCHAR(255) DEFAULT NULL' },
    { table: 'booking_settings', column: 'proposition_body', definition: 'TEXT DEFAULT NULL' },
    // Booking: modèle de mail de report d'entretien (nouvelle date, ou « à reprogrammer »).
    { table: 'booking_settings', column: 'postpone_subject', definition: 'VARCHAR(255) DEFAULT NULL' },
    { table: 'booking_settings', column: 'postpone_body', definition: 'TEXT DEFAULT NULL' },
    // Blocages de dates : portée (pour qui) et période de saisie (#1206).
    {
        table: 'calendar_day_blocks',
        column: 'scope',
        definition: "ENUM('SELF','ALL','SECTOR','USERS') NOT NULL DEFAULT 'SELF'",
    },
    { table: 'calendar_day_blocks', column: 'group_key', definition: "VARCHAR(36) NOT NULL DEFAULT ''" },
    // Historique des modifications enrichi : auteur de la modif + statut avant changement.
    { table: 'company_history', column: 'modified_by', definition: 'INT DEFAULT NULL' },
    { table: 'company_history', column: 'previous_status', definition: 'VARCHAR(50) DEFAULT NULL' },
    // Historique enrichi : valeurs avant/après de chaque champ modifié (JSON [{column, from, to}]).
    { table: 'company_history', column: 'changes', definition: 'JSON DEFAULT NULL' },
    // Todos : soft delete des todos SYSTEM pour ne pas recréer une relance supprimée par l'utilisateur.
    { table: 'todos', column: 'deleted', definition: 'TINYINT(1) NOT NULL DEFAULT 0' },
    { table: 'companies', column: 'ab_id', definition: 'VARCHAR(36) DEFAULT NULL' },
    { table: 'companies_blacklist', column: 'relance_channel', definition: "ENUM('PHONE', 'MAIL') DEFAULT NULL" },
    // Référentiel des secteurs : FK vers sectors ajoutée par migrateSectors (index + contrainte).
    { table: 'companies', column: 'sector_id', definition: 'INT DEFAULT NULL' },
    { table: 'company_conflict', column: 'sector_id', definition: 'INT DEFAULT NULL' },
    { table: 'companies_blacklist', column: 'sector_id', definition: 'INT DEFAULT NULL' },
    // Quarantaine : liste (JSON) des commerciaux candidats pour les conflits
    // multiple_commercials_same_siren, pour ne proposer que ceux-ci en résolution.
    { table: 'company_conflict', column: 'candidate_user_ids', definition: 'TEXT DEFAULT NULL' },
    // Colonne générée : siren = 9 premiers chiffres du siret, utilisée par le
    // regroupement d'entreprises (companiesBySiren). Déclarée dans mysql-init.sql,
    // donc absente des bases créées avant son introduction.
    {
        table: 'companies',
        column: 'siren',
        definition: 'CHAR(9) GENERATED ALWAYS AS (SUBSTRING(`siret`, 1, 9)) STORED',
    },
    // Soft delete des users : la ligne reste (historiques FK) mais sort de tous
    // les workflows (login, listes, directory). Cf. UserRepository.markDeleted.
    { table: 'users', column: 'is_deleted', definition: 'TINYINT(1) NOT NULL DEFAULT 0' },
    { table: 'users', column: 'deleted_at', definition: 'TIMESTAMP NULL DEFAULT NULL' },
    { table: 'external_access', column: 'external_email', definition: 'VARCHAR(255) NULL' },
    { table: 'external_access', column: 'external_first_name', definition: 'VARCHAR(255) NULL' },
    { table: 'external_access', column: 'token', definition: 'VARCHAR(512) NULL' },
    // Calendriers Google liés (#1288) : niveau d'accès Google (une seule lecture
    // ne peut pas recevoir de créneau) et clé opaque des liens de réservation
    // envoyés au candidat (`?cal=…`, jamais l'id Google dans l'URL).
    { table: 'user_calendar_sources', column: 'access_role', definition: "VARCHAR(16) NOT NULL DEFAULT 'owner'" },
    { table: 'user_calendar_sources', column: 'share_key', definition: 'VARCHAR(12) DEFAULT NULL' },
    // Écriture sur un calendrier lié : l'occupation d'un créneau doit savoir dans
    // quel calendrier vit l'événement d'origine (les ids Google sont par calendrier).
    {
        table: 'calendar_slot_occupations',
        column: 'source_calendar_id',
        definition: "VARCHAR(191) NOT NULL DEFAULT 'primary'",
    },
    // Page de réservation : calendrier cible des rendez-vous réservés (NULL = principal).
    { table: 'booking_settings', column: 'calendar_id', definition: 'VARCHAR(191) DEFAULT NULL' },
    // MCP OAuth : user_id + region sur les tables de consentement/refresh
    { table: 'mcp_oauth_clients', column: 'user_id', definition: 'INT DEFAULT NULL' },
    { table: 'mcp_oauth_clients', column: 'region', definition: 'VARCHAR(16) DEFAULT NULL' },
    { table: 'mcp_oauth_refresh_tokens', column: 'user_id', definition: 'INT DEFAULT NULL' },
    { table: 'mcp_oauth_refresh_tokens', column: 'region', definition: "VARCHAR(16) NOT NULL DEFAULT 'reunion'" },
];

/**
 * Emails des users habilités à mener les entretiens AB (liste « Entretien fait
 * par »). Sert uniquement au backfill initial de la colonne is_interviewer :
 * l'équipe déborde le rôle RH (responsables + un admin). Une fois la colonne
 * créée, la liste est éditable en base et n'est plus réécrite par le boot.
 */
const INTERVIEWER_EMAILS = [
    'grondin.rh@disciplina.re', // Loic Grondin
    'boyer.rh@leholding.re', // Céline Boyer
    'gouard.rh@disciplina.re', // Marion Gouard
    'solati.rh@disciplina.re', // Solati Melody
    'armouet.rh@disciplina.re', // Armouet
    'galais.rh@disciplina.re', // Galais
    'nativel.rh@disciplina.re', // Nativel
    'payet.rh@disciplina.re', // Payet
    'direction@disciplina.re', // Lorenzo Encatassamy (Admin)
];

/**
 * Tables that must exist for the current code to work. Same rationale as
 * REQUIRED_COLUMNS: mysql-init.sql only runs on a fresh volume.
 */
const REQUIRED_TABLES: { table: string; ddl: string }[] = [
    {
        // Journal des prises de contact (appels) d'un commercial vers une entreprise.
        // Une ligne = un appel logué ; le commentaire est obligatoire côté service.
        table: 'contact_logs',
        ddl: `CREATE TABLE IF NOT EXISTS contact_logs (
            id INT AUTO_INCREMENT PRIMARY KEY,
            company_id INT NOT NULL,
            user_id INT NOT NULL,
            comment TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE ON UPDATE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
            INDEX idx_contact_company (company_id),
            INDEX idx_contact_user (user_id)
        )`,
    },
    {
        // Quarantaine des entreprises Digiforma en conflit lors de l'import
        // (SIRET manquant/factice, plusieurs commerciaux sur un même SIREN).
        // Une ligne = une entreprise Digiforma non importée ; conclusion/notes
        // portent le type et le détail du conflit.
        table: 'company_conflict',
        ddl: `CREATE TABLE IF NOT EXISTS company_conflict (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT DEFAULT NULL,
            ab_id VARCHAR(36) DEFAULT NULL,
            legal_referent VARCHAR(255) DEFAULT NULL,
            name VARCHAR(255) DEFAULT NULL,
            phone VARCHAR(50) DEFAULT NULL,
            email VARCHAR(255) DEFAULT NULL,
            address VARCHAR(255) DEFAULT NULL,
            sector VARCHAR(255) DEFAULT NULL,
            main_activity VARCHAR(255) DEFAULT NULL,
            siret CHAR(14) DEFAULT NULL,
            idcc CHAR(4) DEFAULT NULL,
            ape CHAR(5) DEFAULT NULL,
            notes TEXT DEFAULT NULL,
            conclusion VARCHAR(255) DEFAULT NULL,
            status VARCHAR(50) DEFAULT NULL,
            relance_date DATE DEFAULT NULL,
            relance_type TINYINT DEFAULT NULL,
            relance_template_id VARCHAR(64) DEFAULT NULL,
            relance_channel ENUM('PHONE', 'MAIL') DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            KEY idx_company_conflict_siret (siret),
            FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE CASCADE
        )`,
    },
    {
        table: 'companies_blacklist',
        ddl: `CREATE TABLE IF NOT EXISTS companies_blacklist (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT,
            legal_referent VARCHAR(255) DEFAULT NULL,
            name VARCHAR(255) NOT NULL,
            phone VARCHAR(50) DEFAULT NULL,
            email VARCHAR(255) DEFAULT NULL,
            address VARCHAR(255) NOT NULL,
            sector VARCHAR(255) DEFAULT NULL,
            main_activity VARCHAR(255) DEFAULT NULL,
            siret CHAR(14) UNIQUE NOT NULL,
            idcc CHAR(4) DEFAULT NULL,
            ape CHAR(5) DEFAULT NULL,
            notes TEXT DEFAULT NULL,
            conclusion VARCHAR(255) NOT NULL DEFAULT '',
            status VARCHAR(50) NOT NULL DEFAULT 'À Réfléchir',
            relance_date DATE DEFAULT NULL,
            relance_type TINYINT DEFAULT NULL,
            relance_template_id VARCHAR(64) DEFAULT NULL,
            relance_channel ENUM('PHONE', 'MAIL') DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            all_blacklist TINYINT DEFAULT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE CASCADE
        )`,
    },
    {
        // Table de lookup pour les types d'accès externe (IMPORT_MAIL, MATCHING, INTERVIEW_SLOTS).
        table: 'external_references',
        ddl: `CREATE TABLE IF NOT EXISTS external_references (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(255) NOT NULL
        )`,
    },
    {
        // Table unifiée des liens signés remplaçant interview_access, match_link et external_link.
        // Chaque ligne représente un lien magique envoyé à un guest (candidat ou entreprise) :
        // signature 128 chars (512 bits), sans code, à durée illimitée (actif jusqu'à clôture).
        table: 'external_access',
        ddl: `CREATE TABLE IF NOT EXISTS external_access (
            signature VARCHAR(191) PRIMARY KEY,
            code CHAR(6) NULL,
            user_id INT NOT NULL,
            external_id VARCHAR(64) NOT NULL,
            external_type ENUM('COMPANY','CANDIDATE') NOT NULL,
            external_email VARCHAR(255) NULL,
            external_first_name VARCHAR(255) NULL,
            token VARCHAR(512) NULL,
            reference_id INT NOT NULL,
            reference_key VARCHAR(255) NOT NULL,
            status ENUM('SENDING','PENDING','AUTHENTICATED','COMPLETED','LOCKED','EXPIRED') NOT NULL DEFAULT 'SENDING',
            attempts TINYINT NOT NULL DEFAULT 0,
            expires_at TIMESTAMP NULL DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_ext_access_reference (reference_id, reference_key),
            INDEX idx_ext_access_external (external_id, external_type),
            CONSTRAINT fk_ext_access_reference FOREIGN KEY (reference_id) REFERENCES external_references (id),
            CONSTRAINT fk_ext_access_user FOREIGN KEY (user_id) REFERENCES users (id)
        )`,
    },
    {
        // Blocage de dates dans l'agenda d'un RH : une ligne par jour et par
        // portée (`scope` = SELF/ALL/SECTOR/USERS). `kind = 'OPEN'` = dérogation
        // personnelle qui annule un blocage collectif pour un seul utilisateur.
        // `group_key` regroupe les jours d'une même période.
        table: 'calendar_day_blocks',
        ddl: `CREATE TABLE IF NOT EXISTS calendar_day_blocks (
            id INT AUTO_INCREMENT PRIMARY KEY,
            day DATE NOT NULL,
            user_id INT DEFAULT NULL,
            kind ENUM('BLOCK','OPEN') NOT NULL DEFAULT 'BLOCK',
            scope ENUM('SELF','ALL','SECTOR','USERS') NOT NULL DEFAULT 'SELF',
            reason VARCHAR(255) NOT NULL,
            created_by INT DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            group_key VARCHAR(36) NOT NULL DEFAULT '',
            scope_key VARCHAR(16) NOT NULL,
            UNIQUE KEY uniq_calendar_day_blocks_scope_day (scope_key, day),
            INDEX idx_calendar_day_blocks_day (day),
            INDEX idx_calendar_day_blocks_user (user_id),
            INDEX idx_calendar_day_blocks_group (group_key),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
            FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
        )`,
    },
    {
        // Cibles d'un blocage collectif : `S:<sector_id>` (membres du secteur,
        // résolus via user_sectors) ou `U:<user_id>` (personnes sélectionnées).
        table: 'calendar_day_block_targets',
        ddl: `CREATE TABLE IF NOT EXISTS calendar_day_block_targets (
            block_id INT NOT NULL,
            target VARCHAR(64) NOT NULL,
            PRIMARY KEY (block_id, target),
            INDEX idx_calendar_day_block_targets_target (target),
            FOREIGN KEY (block_id) REFERENCES calendar_day_blocks(id) ON DELETE CASCADE ON UPDATE CASCADE
        )`,
    },
    {
        // Créneaux occupés par un entretien (date + heure) : un entretien posé
        // sur l'agenda d'un RH bloque le même créneau pour les RH du même
        // secteur (page de réservation, créneaux candidat, agenda interne).
        // `source_event_id` lie la ligne à l'événement Google d'origine.
        table: 'calendar_slot_occupations',
        ddl: `CREATE TABLE IF NOT EXISTS calendar_slot_occupations (
            id INT AUTO_INCREMENT PRIMARY KEY,
            owner_user_id INT NOT NULL,
            start_at DATETIME NOT NULL,
            end_at DATETIME NOT NULL,
            label VARCHAR(255) NOT NULL DEFAULT '',
            source ENUM('CALENDAR','PUBLIC_BOOKING','EXTERNAL_INTERVIEW') NOT NULL DEFAULT 'CALENDAR',
            source_event_id VARCHAR(255) DEFAULT NULL,
            source_calendar_id VARCHAR(191) NOT NULL DEFAULT 'primary',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uniq_calendar_slot_occupations_owner_start (owner_user_id, start_at),
            INDEX idx_calendar_slot_occupations_start (start_at, end_at),
            INDEX idx_calendar_slot_occupations_source_event (source_event_id),
            FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE
        )`,
    },
    {
        // Calendriers Google secondaires liés à l'agenda interne (#1288) : un
        // calendrier du même compte, affiché en lecture seule dans le calendrier.
        table: 'user_calendar_sources',
        ddl: `CREATE TABLE IF NOT EXISTS user_calendar_sources (
            user_id INT NOT NULL,
            calendar_id VARCHAR(191) NOT NULL,
            label VARCHAR(255) NOT NULL,
            color VARCHAR(32) DEFAULT NULL,
            access_role VARCHAR(16) NOT NULL DEFAULT 'owner',
            share_key VARCHAR(12) DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (user_id, calendar_id),
            UNIQUE KEY uniq_user_calendar_sources_share_key (share_key),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE
        )`,
    },
    {
        // Public booking ("Calendly"-style) settings per RH/responsable.
        table: 'booking_settings',
        ddl: `CREATE TABLE IF NOT EXISTS booking_settings (
            user_id INT PRIMARY KEY,
            slug VARCHAR(32) NOT NULL UNIQUE,
            enabled TINYINT NOT NULL DEFAULT 1,
            duration_min INT NOT NULL DEFAULT 30,
            buffer_min INT NOT NULL DEFAULT 0,
            timezone VARCHAR(64) NOT NULL DEFAULT 'Indian/Reunion',
            min_notice_hours INT NOT NULL DEFAULT 12,
            max_days_ahead INT NOT NULL DEFAULT 30,
            -- { "1": [["09:00","12:00"],["14:00","18:00"]], ... } clé = jour ISO 1=lun..7=dim
            working_hours JSON DEFAULT NULL,
            title VARCHAR(255) NOT NULL DEFAULT 'Rendez-vous',
            location VARCHAR(255) DEFAULT NULL,
            calendar_id VARCHAR(191) DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE
        )`,
    },
    {
        // Config du pôle pédagogique : un Google Sheet de suivi d'absences par Peda.
        // Le backend le lit chaque jour (lecture seule) pour générer des brouillons Gmail.
        table: 'peda_config',
        ddl: `CREATE TABLE IF NOT EXISTS peda_config (
            user_id INT PRIMARY KEY,
            sheet_id VARCHAR(128) NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE
        )`,
    },
    {
        // Déduplication des brouillons de relance absence : une ligne = un brouillon
        // déjà généré pour (sheet, feuille, apprenant, colonne "Mail niv").
        table: 'peda_draft_history',
        ddl: `CREATE TABLE IF NOT EXISTS peda_draft_history (
            id INT AUTO_INCREMENT PRIMARY KEY,
            dedup_key VARCHAR(512) NOT NULL UNIQUE,
            user_id INT DEFAULT NULL,
            level VARCHAR(8) NOT NULL,
            recipient VARCHAR(255) NOT NULL DEFAULT '',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
        )`,
    },
    {
        // Réglages applicatifs clé/valeur (ex: heure globale du job de brouillons Peda).
        table: 'app_settings',
        ddl: `CREATE TABLE IF NOT EXISTS app_settings (
            setting_key VARCHAR(64) NOT NULL PRIMARY KEY,
            setting_value TEXT DEFAULT NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )`,
    },
    {
        // Historique des relances commerciales (canal + objet/note), une ligne par relance.
        table: 'relance_history',
        ddl: `CREATE TABLE IF NOT EXISTS relance_history (
            id INT AUTO_INCREMENT PRIMARY KEY,
            company_id INT NOT NULL,
            user_id INT DEFAULT NULL,
            type_relance INT DEFAULT NULL,
            channel ENUM('PHONE', 'MAIL') NOT NULL,
            subject TEXT DEFAULT NULL,
            note TEXT DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE ON UPDATE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
            INDEX idx_relance_history_company (company_id)
        )`,
    },
    {
        // Lieu de rendez-vous par défaut, configurable par l'admin, pour chaque
        // secteur géographique (Nord-Est / Ouest / Sud). Pré-rempli dans la prise
        // de RDV selon le secteur du RH/responsable hôte (reste éditable).
        table: 'sector_settings',
        ddl: `CREATE TABLE IF NOT EXISTS sector_settings (
            sector VARCHAR(64) NOT NULL PRIMARY KEY,
            location VARCHAR(255) NOT NULL DEFAULT '',
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )`,
    },
    {
        // Groupes de tâches par utilisateur. Un même nom peut exister chez deux
        // utilisateurs différents (unique sur (user_id, name)), mais un todo ne peut
        // appartenir qu'à un groupe de son owner (vérifié en service).
        // Déclaré avant `todos` car ce dernier référence cette table via FK.
        table: 'todo_groups',
        ddl: `CREATE TABLE IF NOT EXISTS todo_groups (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            name VARCHAR(100) NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY unique_group_user_name (user_id, name),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
            INDEX idx_todo_groups_user (user_id)
        )`,
    },
    {
        // Todo list personnelle (une ligne = un todo d'un user). source=SYSTEM pour
        // les todos créés automatiquement (AB signé, relance échue) avec source_ref
        // comme clé de déduplication ; deleted=1 = soft delete (ne pas recréer).
        table: 'todos',
        ddl: `CREATE TABLE IF NOT EXISTS todos (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            assigned_by INT DEFAULT NULL,
            title VARCHAR(255) NOT NULL,
            description TEXT DEFAULT NULL,
            deadline DATE DEFAULT NULL,
            position INT NOT NULL DEFAULT 0,
            status ENUM('TODO', 'IN_PROGRESS', 'DONE') NOT NULL DEFAULT 'TODO',
            source ENUM('MANUAL', 'SYSTEM') NOT NULL DEFAULT 'MANUAL',
            source_ref VARCHAR(255) DEFAULT NULL,
            group_id INT DEFAULT NULL,
            deleted TINYINT(1) NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
            FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
            FOREIGN KEY (group_id) REFERENCES todo_groups(id) ON DELETE SET NULL ON UPDATE CASCADE,
            INDEX idx_todos_user (user_id),
            INDEX idx_todos_group (group_id)
        )`,
    },
    {
        // Refresh tokens (session JWT en cookie httpOnly). token_hash = sha256 du
        // token brut, jamais stocké en clair. Rotation à chaque /refresh : revoked_at
        // posé sur l'ancienne ligne, nouvelle ligne créée.
        table: 'refresh_tokens',
        ddl: `CREATE TABLE IF NOT EXISTS refresh_tokens (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            token_hash VARCHAR(64) NOT NULL,
            expires_at TIMESTAMP NOT NULL,
            revoked_at TIMESTAMP NULL DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
            INDEX idx_refresh_user (user_id),
            INDEX idx_refresh_hash (token_hash)
        )`,
    },
    {
        // Clients OAuth enregistrés par claude.ai via DCR (clé en DDL = détection
        // d'existence via INFORMATION_SCHEMA, idempotent sur base existante).
        // user_id / region : dernier utilisateur ayant autorisé ce client.
        table: 'mcp_oauth_clients',
        ddl: `CREATE TABLE IF NOT EXISTS mcp_oauth_clients (
            client_id VARCHAR(128) PRIMARY KEY,
            client_name VARCHAR(255) DEFAULT NULL,
            client_uri VARCHAR(512) DEFAULT NULL,
            logo_uri VARCHAR(512) DEFAULT NULL,
            redirect_uris JSON NOT NULL,
            auth_method VARCHAR(32) NOT NULL DEFAULT 'none',
            scope VARCHAR(255) DEFAULT NULL,
            client_secret VARCHAR(512) DEFAULT NULL,
            client_id_issued_at BIGINT DEFAULT NULL,
            client_secret_expires_at BIGINT DEFAULT NULL,
            user_id INT DEFAULT NULL,
            region VARCHAR(16) DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            last_used_at TIMESTAMP NULL DEFAULT NULL
        )`,
    },
    {
        // Refresh tokens des sessions OAuth MCP : hachés sha256, rotation à
        // chaque échange, révocables. user_id / region : identité et tenant
        // associés au token, utilisés au refresh pour réémettre les tokens.
        table: 'mcp_oauth_refresh_tokens',
        ddl: `CREATE TABLE IF NOT EXISTS mcp_oauth_refresh_tokens (
            id INT AUTO_INCREMENT PRIMARY KEY,
            client_id VARCHAR(128) NOT NULL,
            user_id INT DEFAULT NULL,
            region VARCHAR(16) NOT NULL DEFAULT 'reunion',
            token_hash VARCHAR(64) NOT NULL,
            expires_at TIMESTAMP NOT NULL,
            revoked_at TIMESTAMP NULL DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_mcp_refresh_client (client_id),
            INDEX idx_mcp_refresh_hash (token_hash),
            INDEX idx_mcp_refresh_user (user_id)
        )`,
    },
    {
        // Journal d'accès MCP (MCP_RGPD_AUDIT.md M4) : qui a consulté quoi, sans PII
        // ni résultat. user_id = 0 pour la clé statique. Purge à 365 jours.
        table: 'mcp_audit_log',
        ddl: `CREATE TABLE IF NOT EXISTS mcp_audit_log (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            client_id VARCHAR(128) DEFAULT NULL,
            tool VARCHAR(64) NOT NULL,
            subject_ref VARCHAR(80) DEFAULT NULL,
            args_hash VARCHAR(32) NOT NULL,
            result_count INT NOT NULL DEFAULT 0,
            status VARCHAR(16) NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_mcp_audit_user_date (user_id, created_at),
            INDEX idx_mcp_audit_date (created_at)
        )`,
    },
    {
        // Historique des consentements candidats (GDPR_INF_08.2) : journal en ajout
        // seul, une ligne par type et par événement. candidate_id = UUID MongoDB.
        table: 'candidate_consent_history',
        ddl: `CREATE TABLE IF NOT EXISTS candidate_consent_history (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            candidate_id VARCHAR(36) NOT NULL,
            consent_type ENUM('data_processing', 'data_sharing', 'ai_processing', 'photo_processing') NOT NULL,
            action ENUM('GRANT', 'WITHDRAW') NOT NULL,
            consent_version VARCHAR(32) NOT NULL,
            source ENUM('CREATE', 'UPDATE', 'WITHDRAWAL', 'BACKFILL') NOT NULL,
            recorded_by INT DEFAULT NULL,
            recorded_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
            INDEX idx_consent_history_candidate (candidate_id, consent_type, recorded_at),
            INDEX idx_consent_history_recorded_by (recorded_by),
            CONSTRAINT fk_consent_history_recorded_by FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
        )`,
    },
    {
        // Journal d'accès aux données candidat (GDPR_INF_06.5) : ajout seul, UUID uniquement.
        // candidate_id NULL = consultation d'une liste en masse (result_count = taille).
        table: 'candidate_access_log',
        ddl: `CREATE TABLE IF NOT EXISTS candidate_access_log (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            candidate_id VARCHAR(128) DEFAULT NULL,
            actor_id INT DEFAULT NULL,
            actor_type ENUM('STAFF', 'EXTERNAL') NOT NULL,
            action ENUM('VIEW', 'LIST', 'SSN_UNMASK', 'PDF_EXPORT', 'CV_READ', 'FILE_READ', 'AVATAR_READ') NOT NULL,
            result_count INT NOT NULL DEFAULT 1,
            created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
            INDEX idx_access_log_candidate (candidate_id, created_at),
            INDEX idx_access_log_actor (actor_id, created_at),
            INDEX idx_access_log_date (created_at)
        )`,
    },
    {
        // Référentiel hiérarchique région > secteur > commune (seedé par migrateSectors).
        // `code` n'est unique que par niveau : la commune ANNECY et le secteur ANNECY coexistent.
        table: 'sectors',
        ddl: `CREATE TABLE IF NOT EXISTS sectors (
            id INT AUTO_INCREMENT PRIMARY KEY,
            code VARCHAR(64) NOT NULL,
            label VARCHAR(255) NOT NULL,
            level ENUM('region', 'sector', 'commune') NOT NULL,
            parent_id INT DEFAULT NULL,
            location VARCHAR(255) NOT NULL DEFAULT '',
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY uq_sectors_level_code (level, code),
            KEY idx_sectors_parent_id (parent_id),
            CONSTRAINT fk_sectors_parent_id FOREIGN KEY (parent_id) REFERENCES sectors(id) ON DELETE RESTRICT ON UPDATE CASCADE
        )`,
    },
    {
        table: 'user_sectors',
        ddl: `CREATE TABLE IF NOT EXISTS user_sectors (
            user_id INT NOT NULL,
            sector_id INT NOT NULL,
            PRIMARY KEY (user_id, sector_id),
            KEY idx_user_sectors_sector_id (sector_id),
            CONSTRAINT fk_user_sectors_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
            CONSTRAINT fk_user_sectors_sector_id FOREIGN KEY (sector_id) REFERENCES sectors(id) ON DELETE RESTRICT ON UPDATE CASCADE
        )`,
    },
    {
        // Dossiers Filiz créés depuis Disciplina. start_step : étape choisie à la création
        // (immuable) ; step : étape courante côté Filiz (même valeur à la création).
        table: 'filiz_folders',
        ddl: `CREATE TABLE IF NOT EXISTS filiz_folders (
            folder_id VARCHAR(64) NOT NULL PRIMARY KEY,
            candidate_id VARCHAR(64) NOT NULL,
            class_id VARCHAR(64) NOT NULL,
            start_step TINYINT UNSIGNED NOT NULL,
            step TINYINT UNSIGNED NOT NULL,
            company_siret CHAR(14) DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_filiz_folders_candidate (candidate_id),
            INDEX idx_filiz_folders_class (class_id)
        )`,
    },
    {
        table: 'company_sectors',
        ddl: `CREATE TABLE IF NOT EXISTS company_sectors (
            company_id INT NOT NULL,
            sector_id INT NOT NULL,
            PRIMARY KEY (company_id, sector_id),
            KEY idx_company_sectors_sector_id (sector_id),
            CONSTRAINT fk_company_sectors_company_id FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE ON UPDATE CASCADE,
            CONSTRAINT fk_company_sectors_sector_id FOREIGN KEY (sector_id) REFERENCES sectors(id) ON DELETE RESTRICT ON UPDATE CASCADE
        )`,
    },
];

/** Lieux par défaut (modifiables ensuite par l'admin via l'interface). */
const SECTOR_SETTINGS_DEFAULTS: { sector: string; location: string }[] = [
    { sector: 'Nord-Est', location: 'Disciplina Nord-Est — Sainte-Marie' },
    { sector: 'Ouest', location: 'Disciplina Ouest — Saint-Paul' },
    { sector: 'Sud', location: 'Disciplina Sud — Saint-Pierre' },
];

/**
 * Lieu par défaut du tenant Annemasse (mono-secteur). Doit rester synchronisé
 * avec ANNEMASSE_SECTOR dans utils/sector.ts (valeur en dur ici : les
 * migrations ne doivent pas dépendre de la couche métier).
 */
const ANNEMASSE_SECTOR_SETTINGS_DEFAULTS: { sector: string; location: string }[] = [
    { sector: 'Annemasse', location: 'Disciplina Annemasse' },
];

/** Défaut historique de `booking_settings.timezone`, avant le lot 1 multi-tenant. */
const LEGACY_BOOKING_TIMEZONE = 'Indian/Reunion';

export async function runMysqlMigrations(
    dbQuery: QueryFn = queryDefault,
    timezone: string = TENANT_TIMEZONE.reunion,
): Promise<void> {
    for (const { table, ddl } of REQUIRED_TABLES) {
        const rows = await dbQuery<{ count: number }[]>(
            'SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
            [table],
        );
        if (Number(rows[0]?.count) > 0) continue;
        await dbQuery(ddl);
        logger.info(`MySQL migration: created table ${table}`);
    }

    // Fuseau horaire des pages de réservation, par tenant (lot 1 — voir
    // AUDIT_MULTITENANT.md). La colonne et les lignes créées avant le lot 1 portent
    // le défaut Réunion figé : sur Annemasse les créneaux sortaient décalés de 2 h.
    // mysql-init.sql ne joue que sur un volume neuf, d'où ce rattrapage ici.
    // On n'accepte qu'une valeur issue de TENANT_TIMEZONE (table en dur, jamais
    // d'une entrée utilisateur) : elle est interpolée dans le DDL, MySQL n'acceptant
    // pas de paramètre lié dans une définition de colonne.
    if (!Object.values(TENANT_TIMEZONE).includes(timezone)) {
        throw new Error(`runMysqlMigrations: timezone "${timezone}" is not a known tenant timezone`);
    }
    const bookingTz = await dbQuery<{ COLUMN_DEFAULT: string | null }[]>(
        "SELECT COLUMN_DEFAULT FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'booking_settings' AND COLUMN_NAME = 'timezone'",
    );
    // MySQL 8 renvoie la valeur par défaut d'une colonne VARCHAR entre apostrophes.
    const currentTz = (bookingTz[0]?.COLUMN_DEFAULT ?? '').replace(/^'+|'+$/g, '');
    if (bookingTz[0] && currentTz !== timezone) {
        await dbQuery(`ALTER TABLE booking_settings MODIFY COLUMN timezone VARCHAR(64) NOT NULL DEFAULT '${timezone}'`);
        logger.info(
            { timezone, previous: currentTz },
            'MySQL migration: booking_settings.timezone default set for tenant',
        );
    }

    // Backfill des lignes déjà créées. Filtré sur l'ancien défaut : un fuseau choisi
    // explicitement survit. Aucun champ timezone dans l'UI (seulement un PATCH API),
    // donc aucune valeur existante n'est un choix délibéré.
    if (timezone !== LEGACY_BOOKING_TIMEZONE) {
        const updated = await dbQuery<{ affectedRows: number }>(
            'UPDATE booking_settings SET timezone = ? WHERE timezone = ?',
            [timezone, LEGACY_BOOKING_TIMEZONE],
        );
        if (Number(updated?.affectedRows) > 0) {
            logger.info(
                { timezone, rows: updated.affectedRows },
                'MySQL migration: booking_settings.timezone backfilled from the legacy default',
            );
        }
    }

    // Lignes de lookup de external_references (1=IMPORT_CV, 2=MATCHING,
    // 3=INTERVIEW_SLOTS). Seul mysql-init.sql les semait, or il ne tourne que sur
    // un volume neuf : sur une base existante la table était créée vide et tout
    // INSERT dans external_access violait fk_ext_access_reference. INSERT IGNORE,
    // donc inconditionnel et idempotent.
    await dbQuery(
        "INSERT IGNORE INTO external_references (id, name) VALUES (1, 'IMPORT_CV'), (2, 'MATCHING'), (3, 'INTERVIEW_SLOTS')",
    );

    // Suffixe région sur les signatures de liens externes (`<sig>:<region>`) :
    // élargit char(128) → varchar(191) pour les bases existantes (init.sql ne
    // tourne que sur un volume neuf). Table external_link dépréciée : non concernée.
    const sigCol = await dbQuery<{ COLUMN_TYPE: string }[]>(
        "SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'external_access' AND COLUMN_NAME = 'signature'",
    );
    if (sigCol[0] && sigCol[0].COLUMN_TYPE === 'char(128)') {
        await dbQuery('ALTER TABLE external_access MODIFY COLUMN signature VARCHAR(191) NOT NULL');
        logger.info('MySQL migration: widened external_access.signature to VARCHAR(191)');
    }

    // #1120 : client_secret DCR chiffré (AES-256-GCM, iv:tag:data > 128 car.) →
    // élargit la colonne puis chiffre les secrets legacy en clair.
    const secretCol = await dbQuery<{ CHARACTER_MAXIMUM_LENGTH: number }[]>(
        "SELECT CHARACTER_MAXIMUM_LENGTH FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'mcp_oauth_clients' AND COLUMN_NAME = 'client_secret'",
    );
    if (secretCol[0] && Number(secretCol[0].CHARACTER_MAXIMUM_LENGTH) < 512) {
        await dbQuery('ALTER TABLE mcp_oauth_clients MODIFY COLUMN client_secret VARCHAR(512) DEFAULT NULL');
        logger.info('MySQL migration: widened mcp_oauth_clients.client_secret to VARCHAR(512)');
    }
    const plainSecrets = await dbQuery<{ client_id: string; client_secret: string }[]>(
        'SELECT client_id, client_secret FROM mcp_oauth_clients WHERE client_secret IS NOT NULL',
    );
    for (const row of plainSecrets) {
        if (isEncryptedToken(row.client_secret)) continue;
        await dbQuery('UPDATE mcp_oauth_clients SET client_secret = ? WHERE client_id = ?', [
            encryptToken(row.client_secret),
            row.client_id,
        ]);
    }

    for (const { table, column, definition } of REQUIRED_COLUMNS) {
        const rows = await dbQuery<{ count: number }[]>(
            'SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
            [table, column],
        );
        if (Number(rows[0]?.count) > 0) continue;

        // Identifiers come from the hardcoded list above, never from user input
        await dbQuery(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        logger.info(`MySQL migration: added column ${table}.${column}`);
    }

    // Index sur la colonne générée siren (déclaré dans mysql-init.sql) : il doit
    // suivre la colonne backfillée ci-dessus sur les bases existantes.
    const sirenIndex = await dbQuery<{ count: number }[]>(
        "SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companies' AND INDEX_NAME = 'idx_companies_siren'",
    );
    if (Number(sirenIndex[0]?.count) === 0) {
        await dbQuery('CREATE INDEX idx_companies_siren ON companies (siren)');
        logger.info('MySQL migration: created index idx_companies_siren');
    }

    // Blocages de dates historiques (#1206) : les lignes existantes n'avaient
    // qu'un jour et deux portées (`user_id NULL` = tout le monde). On rend la
    // portée explicite et on rattache chaque jour à sa propre période — une
    // entrée par jour dans l'interface, comme avant.
    const globalBlocks = await dbQuery<{ affectedRows: number }>(
        "UPDATE calendar_day_blocks SET scope = 'ALL' WHERE kind = 'BLOCK' AND user_id IS NULL AND scope = 'SELF'",
    );
    if (Number(globalBlocks?.affectedRows) > 0) {
        logger.info(
            { rows: globalBlocks.affectedRows },
            'MySQL migration: calendar_day_blocks global blocks scoped ALL',
        );
    }
    const blockGroups = await dbQuery<{ affectedRows: number }>(
        "UPDATE calendar_day_blocks SET group_key = CONCAT('L', id) WHERE kind = 'BLOCK' AND group_key = ''",
    );
    if (Number(blockGroups?.affectedRows) > 0) {
        logger.info({ rows: blockGroups.affectedRows }, 'MySQL migration: calendar_day_blocks periods backfilled');
    }
    const blockGroupIndex = await dbQuery<{ count: number }[]>(
        "SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'calendar_day_blocks' AND INDEX_NAME = 'idx_calendar_day_blocks_group'",
    );
    if (Number(blockGroupIndex[0]?.count) === 0) {
        await dbQuery('CREATE INDEX idx_calendar_day_blocks_group ON calendar_day_blocks (group_key)');
        logger.info('MySQL migration: created index idx_calendar_day_blocks_group');
    }

    // Rôle PEDA (2026-07-08) : élargit l'ENUM users.role. mysql-init.sql ne
    // tourne que sur un volume neuf, les bases existantes sont migrées ici.
    const roleColumn = await dbQuery<{ COLUMN_TYPE: string }[]>(
        "SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role'",
    );
    if (roleColumn[0] && !roleColumn[0].COLUMN_TYPE.includes('PEDA')) {
        await dbQuery(
            "ALTER TABLE users MODIFY COLUMN role ENUM('ADMIN', 'RESPONSABLE', 'COMMERCIAL', 'RH', 'PEDA') NOT NULL",
        );
        logger.info('MySQL migration: added PEDA to users.role enum');
    }

    // Seed des lieux de RDV par secteur. INSERT IGNORE : ne réécrit pas une valeur
    // déjà personnalisée par l'admin, crée seulement les lignes manquantes.
    // Le tenant est déduit du fuseau (un seul appel par base dans index.ts) :
    // Annemasse est mono-secteur (« Annemasse »), les 3 zones Réunion copiées
    // par l'init d'origine y sont en outre purgées (cf. GEO-11).
    if (timezone === TENANT_TIMEZONE.annemasse) {
        for (const { sector, location } of ANNEMASSE_SECTOR_SETTINGS_DEFAULTS) {
            await dbQuery('INSERT IGNORE INTO sector_settings (sector, location) VALUES (?, ?)', [sector, location]);
        }
        await dbQuery("DELETE FROM sector_settings WHERE sector IN ('Nord-Est', 'Ouest', 'Sud')");
    } else {
        for (const { sector, location } of SECTOR_SETTINGS_DEFAULTS) {
            await dbQuery('INSERT IGNORE INTO sector_settings (sector, location) VALUES (?, ?)', [sector, location]);
        }
        await dbQuery("DELETE FROM sector_settings WHERE sector = 'Annemasse'");
    }

    // Référentiel hiérarchique des secteurs : seed, FK sector_id, backfill depuis
    // les libellés (companies.sector, users.sectors). Après le seed de sector_settings
    // dont il reprend les lieux de RDV.
    await migrateSectors(dbQuery, timezone === TENANT_TIMEZONE.annemasse ? 'annemasse' : 'reunion');

    // Marqueur « fait passer les entretiens » (2026-07-09) : la liste « Entretien
    // fait par » de l'AB déborde le rôle RH. On ajoute la colonne et on coche la
    // liste initiale UNIQUEMENT à la création de la colonne, pour ne pas réécrire
    // les choix ultérieurs (un décochage en base doit survivre aux redéploiements).
    const interviewerCol = await dbQuery<{ count: number }[]>(
        "SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'is_interviewer'",
    );
    if (Number(interviewerCol[0]?.count) === 0) {
        await dbQuery('ALTER TABLE users ADD COLUMN is_interviewer TINYINT(1) NOT NULL DEFAULT 0');
        const placeholders = INTERVIEWER_EMAILS.map(() => '?').join(', ');
        await dbQuery(`UPDATE users SET is_interviewer = 1 WHERE email IN (${placeholders})`, INTERVIEWER_EMAILS);
        logger.info('MySQL migration: added users.is_interviewer and seeded the AB interviewer list');
    }

    // Todos : auteur de l'assignation (2026-08-13). user_id reste le destinataire
    // de la tâche ; assigned_by = l'utilisateur qui l'a créée/assignée (NULL pour
    // les todos SYSTEM). Les lignes existantes étaient toutes auto-assignées :
    // backfill assigned_by = user_id à la création de la colonne.
    const assignedByCol = await dbQuery<{ count: number }[]>(
        "SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'todos' AND COLUMN_NAME = 'assigned_by'",
    );
    if (Number(assignedByCol[0]?.count) === 0) {
        await dbQuery('ALTER TABLE todos ADD COLUMN assigned_by INT DEFAULT NULL AFTER user_id');
        await dbQuery('UPDATE todos SET assigned_by = user_id WHERE assigned_by IS NULL');
        await dbQuery('ALTER TABLE todos ADD KEY idx_todos_assigned_by (assigned_by)');
        logger.info('MySQL migration: added todos.assigned_by and backfilled it to user_id');
    }

    // Le FK ci-dessous refuserait des todos orphelins (assignataire supprimé hors
    // FOREIGN_KEY_CHECKS, cf. seed de dev) : purge préalable, idempotente. Étape
    // séparée du backfill pour survivre à une application partielle.
    await dbQuery('DELETE t FROM todos t LEFT JOIN users u ON u.id = t.user_id WHERE u.id IS NULL');

    const assignedByFk = await dbQuery<{ count: number }[]>(
        "SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'todos' AND CONSTRAINT_NAME = 'fk_todos_assigned_by'",
    );
    if (Number(assignedByFk[0]?.count) === 0) {
        await dbQuery(
            'ALTER TABLE todos ADD CONSTRAINT fk_todos_assigned_by FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE',
        );
        logger.info('MySQL migration: added todos FK fk_todos_assigned_by');
    }

    // Groupes de tâches : colonne group_id et table todo_groups (2026-08-21)
    const groupIdCol = await dbQuery<{ count: number }[]>(
        "SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'todos' AND COLUMN_NAME = 'group_id'",
    );
    if (Number(groupIdCol[0]?.count) === 0) {
        await dbQuery('ALTER TABLE todos ADD COLUMN group_id INT DEFAULT NULL AFTER assigned_by');
        await dbQuery('ALTER TABLE todos ADD KEY idx_todos_group (group_id)');
        logger.info('MySQL migration: added todos.group_id');
    }

    const todoGroupsFk = await dbQuery<{ count: number }[]>(
        "SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'todos' AND CONSTRAINT_NAME = 'fk_todos_group_id'",
    );
    if (Number(todoGroupsFk[0]?.count) === 0) {
        // Ensure orphan group_ids are cleared before adding FK (old rows created before groups existed)
        await dbQuery(
            'UPDATE todos SET group_id = NULL WHERE group_id IS NOT NULL AND group_id NOT IN (SELECT id FROM todo_groups)',
        );
        // MySQL requires the column to be indexed for FK; already added above.
        try {
            await dbQuery(
                'ALTER TABLE todos ADD CONSTRAINT fk_todos_group_id FOREIGN KEY (group_id) REFERENCES todo_groups(id) ON DELETE SET NULL ON UPDATE CASCADE',
            );
            logger.info('MySQL migration: added todos FK fk_todos_group_id');
        } catch (e: unknown) {
            // FK may fail on TiDB if todo_groups doesn't exist yet due to REQUIRED_TABLES loop ordering;
            // the REQUIRED_TABLES creation above is idempotent and will have created it.
            logger.warn({ err: e }, 'MySQL migration: failed to add fk_todos_group_id');
        }
    }

    // RBAC : séparation rôles métier / permissions (2026-07-20). On crée les tables
    // de référence, on ajoute les FK à users, on migre les données existantes et
    // on supprime l'ancienne colonne role.
    const permissionsTable = await dbQuery<{ count: number }[]>(
        "SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'permissions'",
    );
    if (Number(permissionsTable[0]?.count) === 0) {
        await dbQuery(`CREATE TABLE IF NOT EXISTS permissions (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(50) NOT NULL UNIQUE
        )`);
        await dbQuery(
            "INSERT IGNORE INTO permissions (id, name) VALUES (1, 'EMPLOYEE'), (2, 'RESPONSABLE'), (3, 'ADMIN')",
        );
        logger.info('MySQL migration: created permissions table');
    }

    const rolesTable = await dbQuery<{ count: number }[]>(
        "SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'roles'",
    );
    if (Number(rolesTable[0]?.count) === 0) {
        await dbQuery(`CREATE TABLE IF NOT EXISTS roles (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(50) NOT NULL UNIQUE
        )`);
        await dbQuery(
            "INSERT IGNORE INTO roles (id, name) VALUES (1, 'COMMERCIAL'), (2, 'RH'), (3, 'PEDA'), (4, 'AD'), (5, 'GESTION')",
        );
        logger.info('MySQL migration: created roles table');
    }

    // Permission guest (2026-08-27) : niveau 0, aucun accès staff. Ajout
    // idempotent pour les bases où la table permissions existe déjà.
    await dbQuery("INSERT IGNORE INTO permissions (id, name) VALUES (4, 'GUEST')");

    // Rôle guest JWT (2026-08-27) : identifie les sessions externes signées.
    await dbQuery("INSERT IGNORE INTO roles (id, name) VALUES (6, 'EXTERNAL_GUEST')");

    // Ajout des colonnes role_id / permission_id si absentes.
    const roleIdCol = await dbQuery<{ count: number }[]>(
        "SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role_id'",
    );
    if (Number(roleIdCol[0]?.count) === 0) {
        // Ajouter les colonnes (d'abord NULL pour la migration)
        await dbQuery('ALTER TABLE users ADD COLUMN role_id INT DEFAULT NULL AFTER password');
        await dbQuery('ALTER TABLE users ADD COLUMN permission_id INT DEFAULT NULL AFTER role_id');

        // Migration des anciennes valeurs role → role_id / permission_id
        // ADMIN → GESTION (5) + ADMIN (3)
        await dbQuery("UPDATE users SET role_id = 5, permission_id = 3 WHERE role = 'ADMIN'");
        // COMMERCIAL → COMMERCIAL (1) + EMPLOYEE (1)
        await dbQuery("UPDATE users SET role_id = 1, permission_id = 1 WHERE role = 'COMMERCIAL'");
        // RH → RH (2) + EMPLOYEE (1)
        await dbQuery("UPDATE users SET role_id = 2, permission_id = 1 WHERE role = 'RH'");
        // PEDA → PEDA (3) + EMPLOYEE (1)
        await dbQuery("UPDATE users SET role_id = 3, permission_id = 1 WHERE role = 'PEDA'");
        // RESPONSABLE → COMMERCIAL (1) par défaut + RESPONSABLE (2)
        // Ces utilisateurs doivent être revus manuellement pour leur rôle métier.
        await dbQuery("UPDATE users SET role_id = 1, permission_id = 2 WHERE role = 'RESPONSABLE'");
        const responsibleUsers = await dbQuery<{ id: number; email: string }[]>(
            "SELECT id, email FROM users WHERE role = 'RESPONSABLE'",
        );
        if (responsibleUsers.length > 0) {
            logger.warn(
                { users: responsibleUsers.map((u) => u.email) },
                `RBAC migration: ${responsibleUsers.length} former RESPONSABLE users defaulted to COMMERCIAL role + RESPONSABLE permission. Assign their real job role manually.`,
            );
        }

        // Passage en NOT NULL
        await dbQuery('ALTER TABLE users MODIFY COLUMN role_id INT NOT NULL');
        await dbQuery('ALTER TABLE users MODIFY COLUMN permission_id INT NOT NULL');

        // Ajout des FK
        await dbQuery(
            'ALTER TABLE users ADD CONSTRAINT fk_users_role_id FOREIGN KEY (role_id) REFERENCES roles(id) ON UPDATE CASCADE',
        );
        await dbQuery(
            'ALTER TABLE users ADD CONSTRAINT fk_users_permission_id FOREIGN KEY (permission_id) REFERENCES permissions(id) ON UPDATE CASCADE',
        );

        // Création des index
        await dbQuery('CREATE INDEX idx_users_role_id ON users (role_id)');
        await dbQuery('CREATE INDEX idx_users_permission_id ON users (permission_id)');

        // Suppression de l'ancienne colonne role
        const oldRoleCol = await dbQuery<{ count: number }[]>(
            "SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role'",
        );
        if (Number(oldRoleCol[0]?.count) > 0) {
            // En production (TiDB) on ne peut pas DROP COLUMN avec des FK qui
            // référencent la table ; on cascade d'abord les FK existantes.
            await dbQuery('ALTER TABLE users DROP COLUMN role');
            logger.info('MySQL migration: dropped users.role, replaced by role_id + permission_id FK');
        }

        logger.info('MySQL migration: RBAC migration complete (roles + permissions tables created, users migrated)');
    }

    // Calendriers liés (#1288) : clé opaque des liens de réservation (`?cal=…`) et
    // index unique. `share_key` est ajouté par REQUIRED_COLUMNS ci-dessus ; les
    // lignes créées avant l'ajout de la colonne sont complétées ici.
    const shareKeyIndex = await dbQuery<{ count: number }[]>(
        "SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_calendar_sources' AND INDEX_NAME = 'uniq_user_calendar_sources_share_key'",
    );
    if (Number(shareKeyIndex[0]?.count) === 0) {
        await dbQuery(
            'UPDATE user_calendar_sources SET share_key = SUBSTRING(MD5(RAND()), 1, 12) WHERE share_key IS NULL',
        );
        await dbQuery(
            'ALTER TABLE user_calendar_sources ADD UNIQUE KEY uniq_user_calendar_sources_share_key (share_key)',
        );
        logger.info('MySQL migration: added user_calendar_sources.share_key and its unique index');
    }
}
