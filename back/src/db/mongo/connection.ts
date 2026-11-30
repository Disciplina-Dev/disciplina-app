import mongoose, { type Connection, type Model } from 'mongoose';
import { randomUUID } from 'crypto';
import { env } from '../../config/env';
import { logger } from '../../external/logger';
import { MailTemplateModel } from './schemas/mailTemplate.schema';
import { SHARED_RH_USER_ID } from '../../services/MailTemplateService';

const MONGO_URI =
    env.NODE_ENV === 'production'
        ? env.MONGO_URI!
        : `mongodb://${env.MONGO_ROOT_USERNAME}:${env.MONGO_ROOT_PASSWORD}@${env.MONGO_HOST}:${env.MONGO_PORT}/${env.MONGO_DB_NAME}?authSource=admin`;

const MONGO_ANNEMASSE_URI =
    env.NODE_ENV === 'production'
        ? env.MONGO_ANNEMASSE_URI!
        : `mongodb://${env.MONGO_ANNEMASSE_USERNAME ?? env.MONGO_ROOT_USERNAME}:${env.MONGO_ANNEMASSE_PASSWORD ?? env.MONGO_ROOT_PASSWORD}@${env.MONGO_HOST}:${env.MONGO_PORT}/${env.MONGO_ANNEMASSE_DATABASE}?authSource=admin`;

/** URI MongoDB d'un tenant, pour les outils en ligne de commande (`src/cli/`). */
export function mongoUriForRegion(region: 'reunion' | 'annemasse'): string {
    return region === 'annemasse' ? MONGO_ANNEMASSE_URI : MONGO_URI;
}

const MONGO_CONNECTION_OPTIONS = {
    maxPoolSize: 10,
    minPoolSize: 2,
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000,
} as const;

let annemasseConnection: Connection | undefined;

export function getAnnemasseConnection(): Connection {
    if (!annemasseConnection) {
        annemasseConnection = mongoose.createConnection(MONGO_ANNEMASSE_URI, MONGO_CONNECTION_OPTIONS);
    }
    return annemasseConnection;
}

/**
 * Patches the candidates collection validator to fix inconsistencies
 * between the original mongo-init.js schema and the actual application schema.
 */
async function patchCandidatesValidator(conn: Connection): Promise<void> {
    await conn.db!.command({
        collMod: 'candidates',
        validator: {
            $jsonSchema: {
                bsonType: 'object',
                required: ['status'],
                properties: {
                    _id: { bsonType: 'string' },
                    candidate_id: { bsonType: 'string' },
                    created_at: { bsonType: 'date' },
                    created_by: { bsonType: 'string' },
                    status: {
                        enum: [
                            'SEEKING',
                            'NOT_SEEKING',
                            'UNAVAILABLE',
                            'CANCELLED',
                            'MATCHED',
                            'CONTRACT',
                            'IMMERSING',
                            'BANNED',
                            'TEST_FAILED',
                        ],
                    },
                    // « SA » reste accepté pour les documents écrits avant le renommage en CADGA.
                    tp_types: { bsonType: 'array', items: { enum: ['AD', 'CC', 'NTC', 'REM', 'CADGA', 'SA'] } },
                    training_site: { enum: ['NORD_SAINTE_MARIE', 'OUEST_SAINT_PAUL', 'SUD_SAINT_PIERRE'] },
                    training_sites: {
                        bsonType: 'array',
                        items: { enum: ['NORD_SAINTE_MARIE', 'OUEST_SAINT_PAUL', 'SUD_SAINT_PIERRE'] },
                    },
                    immersion_agreement: { bsonType: 'bool' },
                    // Free-text strings — no enum constraint
                    desired_sectors: { bsonType: 'array', items: { bsonType: 'string' } },
                    expected_company_skills: { bsonType: 'array', items: { bsonType: 'string' } },
                    identity: {
                        bsonType: 'object',
                        required: ['full_name', 'email', 'phone'],
                        properties: {
                            full_name: { bsonType: 'string' },
                            date_of_birth: { bsonType: 'date' },
                            place_of_birth: { bsonType: 'string' },
                            age: { bsonType: 'int' },
                            address: { bsonType: 'string' },
                            postal_code: { bsonType: 'string' },
                            city: { bsonType: 'string' },
                            email: { bsonType: 'string' },
                            phone: { bsonType: 'string' },
                            driving_license_b: { bsonType: 'bool' },
                            has_vehicle: { bsonType: 'bool' },
                            transport_means: { bsonType: 'string' },
                            // Chiffré (GDPR_INF_02.3) : chaîne `h1:…` ; bool toléré pour les fiches pas encore migrées.
                            psh_referral_request: { bsonType: ['bool', 'string'] },
                            had_apprenticeship_contract: { bsonType: 'bool' },
                            description: { bsonType: 'string' },
                            description_locked: { bsonType: 'bool' },
                        },
                    },
                    education: {
                        bsonType: 'object',
                        properties: {
                            school_level: {
                                enum: [
                                    'CAP_BEP_WITH_1Y_EXP',
                                    'PREMIERE_TERMINALE',
                                    'PREMIERE_TERMINALE_WITH_1Y_EXP',
                                    'BAC',
                                    'BAC_WITH_1Y_EXP',
                                    'BAC_PLUS',
                                    'BAC_PLUS_2',
                                    'BAC_PLUS_2_PLUS',
                                    'BAC_PLUS_3_PLUS',
                                ],
                            },
                            justification: { bsonType: 'string' },
                        },
                    },
                    support: {
                        bsonType: 'object',
                        properties: {
                            france_travail_registered: { bsonType: 'bool' },
                            france_travail_agency: { bsonType: 'string' },
                            mission_locale_registered: { bsonType: 'bool' },
                            mission_locale_city: { bsonType: 'string' },
                        },
                    },
                    background: {
                        bsonType: 'object',
                        properties: {
                            last_diploma: { bsonType: 'string' },
                            previous_trainings: { bsonType: 'string' },
                            professional_experiences: {
                                bsonType: 'array',
                                items: {
                                    bsonType: 'object',
                                    properties: {
                                        position: { bsonType: 'string' },
                                        duration: { bsonType: 'string' },
                                        responsibilities: { bsonType: 'string' },
                                        company: { bsonType: 'string' },
                                    },
                                },
                            },
                        },
                    },
                    profile: {
                        bsonType: 'object',
                        properties: {
                            french_level: { bsonType: 'int', minimum: 1, maximum: 10 },
                            english_level: { bsonType: 'int', minimum: 1, maximum: 10 },
                            other_languages: { bsonType: 'array', items: { bsonType: 'string' } },
                            strengths_and_improvements: { bsonType: 'string' },
                            qualities: { bsonType: 'array', maxItems: 3, items: { bsonType: 'string' } },
                            defects: { bsonType: 'array', maxItems: 3, items: { bsonType: 'string' } },
                            digital_skills: { bsonType: 'array', items: { bsonType: 'string' } },
                            ready_for_challenges: { bsonType: 'bool' },
                            hobbies: { bsonType: 'string' },
                        },
                    },
                    professional_projects: {
                        bsonType: 'object',
                        properties: {
                            career_objectives: { bsonType: 'string' },
                            desired_skills: { bsonType: 'string' },
                            apprenticeship_motivation: { bsonType: 'string' },
                            training_expectations: { bsonType: 'string' },
                        },
                    },
                    skills_assessment: {
                        bsonType: 'array',
                        items: {
                            bsonType: 'object',
                            properties: {
                                competence: { bsonType: 'string' },
                                level: { enum: ['A', 'ECA', 'NA', 'NE'] },
                            },
                        },
                    },
                    job_info: {
                        bsonType: 'object',
                        properties: {
                            domain_motivation: { bsonType: 'string' },
                            questions_concerns: { bsonType: 'string' },
                            availability_date: { bsonType: 'date' },
                            // Free-text string (not an array of city enums)
                            geographic_mobility: { bsonType: 'array', items: { bsonType: 'string' } },
                            weekend_work: { bsonType: 'bool' },
                            job_search_platforms: { bsonType: 'string' },
                            discovery_source: {
                                enum: [
                                    'SOCIAL_MEDIA',
                                    'FRANCE_TRAVAIL',
                                    'MISSION_LOCALE',
                                    'WORD_OF_MOUTH',
                                    'KOANN',
                                    'E2CR',
                                    'TELEVISION_PUB',
                                    'SALON',
                                    'RSMA',
                                    'OTHER',
                                ],
                            },
                        },
                    },
                    synthesis: {
                        bsonType: 'object',
                        properties: {
                            feasibility_conclusion: { bsonType: 'string' },
                            pathway_relevance: { bsonType: 'string' },
                            special_needs: { bsonType: 'string' },
                            pedagogical_recommendations: {
                                bsonType: 'object',
                                properties: {
                                    office_tools_reinforcement: { bsonType: 'bool' },
                                    written_communication_support: { bsonType: 'bool' },
                                    oral_confidence_development: { bsonType: 'bool' },
                                    time_management_support: { bsonType: 'bool' },
                                    professional_posture_work: { bsonType: 'bool' },
                                    enhanced_company_immersion: { bsonType: 'bool' },
                                    psh_specific_support: { bsonType: ['bool', 'string'] },
                                    individual_follow_up: { bsonType: 'bool' },
                                    language_training: { bsonType: 'bool' },
                                    stress_management_follow_up: { bsonType: 'bool' },
                                },
                            },
                            other_recommendations: { bsonType: 'string' },
                            important_note: { bsonType: 'string' },
                            location: { bsonType: 'string' },
                            date: { bsonType: 'date' },
                            recruiter_signature: { bsonType: 'string' },
                            candidate_signature: { bsonType: 'string' },
                        },
                    },
                    pdf_link: { bsonType: 'string' },
                },
            },
        },
        validationLevel: 'moderate',
    });
}

/**
 * Rend les modèles de mail RH communs : reverse les anciens modèles RH
 * (stockés par user) vers le propriétaire partagé. Idempotent.
 */
async function shareRhMailTemplates<T>(model: Model<T>): Promise<void> {
    const res = await model.updateMany(
        { scope: 'rh', user_id: { $ne: SHARED_RH_USER_ID } },
        { $set: { user_id: SHARED_RH_USER_ID } },
    );
    if (res.modifiedCount) {
        logger.info({ count: res.modifiedCount }, 'MongoDB: modèles RH rendus communs');
    }
}

/**
 * Convertit l'ancien format mono-PJ (`attachment`: objet|null) vers le nouveau
 * tableau `attachments` (0..n). Idempotent : un document déjà migré n'a plus le
 * champ `attachment`.
 */
async function migrateMailTemplateAttachments(model: Model<unknown>): Promise<void> {
    const legacy = await model.collection.find({ attachment: { $exists: true } }).toArray();
    if (legacy.length === 0) return;

    let converted = 0;
    for (const raw of legacy) {
        const doc = raw as {
            _id: unknown;
            attachment?: { filename?: string; contentType?: string; driveFileId?: string } | null;
        };
        const update: Record<string, unknown> = { $unset: { attachment: '' } };
        if (doc.attachment?.driveFileId) {
            update.$set = {
                attachments: [
                    {
                        id: randomUUID(),
                        filename: doc.attachment.filename ?? 'piece-jointe',
                        contentType: doc.attachment.contentType ?? 'application/octet-stream',
                        driveFileId: doc.attachment.driveFileId,
                    },
                ],
            };
        }
        await model.collection.updateOne({ _id: doc._id as mongoose.Types.ObjectId }, update);
        converted++;
    }
    logger.info({ count: converted }, 'MongoDB: pièces jointes de modèles migrées vers un tableau');
}

async function patchAndSeed(
    region: 'reunion' | 'annemasse',
    conn: Connection,
    mailTemplateModel: Model<unknown>,
): Promise<void> {
    try {
        await patchCandidatesValidator(conn);
    } catch (err) {
        logger.warn({ err }, `MongoDB (${region}): validator patch failed`);
    }
    try {
        await shareRhMailTemplates(mailTemplateModel);
    } catch (err) {
        logger.warn({ err }, `MongoDB (${region}): partage modèles RH échoué`);
    }
    try {
        await migrateMailTemplateAttachments(mailTemplateModel);
    } catch (err) {
        logger.warn({ err }, `MongoDB (${region}): migration pièces jointes modèles échouée`);
    }
}

export async function connectMongoDB(): Promise<void> {
    await mongoose.connect(MONGO_URI, MONGO_CONNECTION_OPTIONS);
    const annemasse = getAnnemasseConnection();
    await annemasse.asPromise();
    const annemasseMailModel =
        annemasse.models.MailTemplate ?? annemasse.model('MailTemplate', MailTemplateModel.schema);
    await patchAndSeed('reunion', mongoose.connection, MailTemplateModel);
    await patchAndSeed('annemasse', annemasse, annemasseMailModel);
}
