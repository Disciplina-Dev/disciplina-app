import { Candidate } from '../types/candidate.types';
import { Offer } from '../types/offer.types';
import { NeedsAnalysis, CompanyInfos, Referents } from '../types/needsAnalysisNoSql.types';
import { FilizAddress, FilizCreateFolderPayload, FilizPersonInfos, FilizStartStep } from '../external/filiz/type';
import { FilizService } from '../external/filiz/filiz.service';
import { logger } from '../external/logger';
import { CandidateService } from './CandidateService';
import { assertConsent, ConsentType } from './consentGuard';
import { AlternantRepository } from '../repositories/mongo/AlternantRepository';
import { AlternantFiliz } from '../types/alternant.types';
import { CandidateEmployerService } from './CandidateEmployerService';
import {
    isAdult,
    mapCandidateToFilizBasics,
    mapCandidateToFilizStudent,
    missingFilizBasicFields,
    missingFilizStudentFields,
    splitFullName,
} from './mappers/candidate.mapper';

export type FilizFolderCreation =
    | { ok: true; folderId: string; step?: FilizStartStep }
    | { ok: false; status: 404 | 422 | 500 | 502; error: string; missing?: string[] };

export interface FilizEmployer {
    siret?: string;
    legalName?: string;
    contact?: FilizPersonInfos;
    missionTitle?: string;
    missionDescription?: string;
    /** Adresse de réalisation du contrat (AB), si renseignée. Sinon Filiz garde son défaut. */
    realizationAddress?: FilizAddress;
}

export type FilizFolderPreparation =
    | { ok: true; payload: FilizCreateFolderPayload; step: FilizStartStep; companySiret: string | null }
    | { ok: false; error: string; missing?: string[] };

// Le contact de recrutement prime sur le représentant légal ; Filiz exige prénom, nom et email.
function contactFromReferents(referents: Referents | undefined): FilizPersonInfos | undefined {
    for (const referent of [referents?.recruitment_referents, referents?.legal_referents]) {
        if (!referent?.email || !referent.name) continue;
        const { firstName, lastName } = splitFullName(referent.name);
        if (firstName && lastName) return { firstName, lastName, mailAddress: referent.email };
    }
    return undefined;
}

export function extractFilizEmployer(offer: Offer | null, needsAnalysis: NeedsAnalysis | null): FilizEmployer {
    const siret = needsAnalysis?.company_infos?.siret?.replace(/\s/g, '');
    const descriptions = [...new Set((offer?.desired_tp ?? []).flatMap((tp) => tp.description_missions ?? []))];
    return {
        siret: siret && /^\d{14}$/.test(siret) ? siret : undefined,
        legalName: needsAnalysis?.company_infos?.name,
        contact: contactFromReferents(needsAnalysis?.referents ?? offer?.referents),
        missionTitle: offer?.title || undefined,
        missionDescription: descriptions.length > 0 ? descriptions.join('\n') : undefined,
        realizationAddress: toFilizRealizationAddress(needsAnalysis?.company_infos),
    };
}

// Adresse de réalisation du contrat : rue saisie dans l'AB + code postal / commune
// du siège (Filiz attend une adresse structurée). Sans adresse saisie, on ne
// transmet rien : Filiz conserve l'adresse de l'entreprise comme lieu du contrat.
function toFilizRealizationAddress(infos?: CompanyInfos | null): FilizAddress | undefined {
    const street = infos?.contract_address?.trim();
    if (!street) return undefined;
    return {
        street,
        city: infos?.commune?.trim() ?? '',
        country: 'France',
        postcode: infos?.postal_code?.trim() ?? '',
    };
}

// Plus haute étape dont tous les champs obligatoires sont connus ; sinon l'étudiant et l'entreprise
// complètent leurs informations dans Filiz (étape 1).
export function pickFilizStartStep(candidate: Candidate, employer: FilizEmployer): FilizStartStep {
    if (missingFilizStudentFields(candidate).length > 0 || !employer.contact) return 1;
    return employer.siret ? 4 : 3;
}

export function buildFilizFolderPayload(
    candidate: Candidate,
    employer: FilizEmployer,
    step: FilizStartStep,
    classId: string,
    fileManager: FilizPersonInfos,
): FilizCreateFolderPayload {
    return {
        studentInfos: step === 1 ? mapCandidateToFilizBasics(candidate) : mapCandidateToFilizStudent(candidate),
        ...(step === 4 && employer.siret
            ? {
                  companyInfos: {
                      siretNumber: employer.siret,
                      sirenNumber: employer.siret.slice(0, 9),
                      legalName: employer.legalName,
                  },
              }
            : {}),
        contactCompanyInfos: employer.contact,
        fileManagerInfos: fileManager,
        config: {
            folder: {
                type: 'STUDY',
                // Étape 4 : Filiz exige le type de contrat ; Disciplina ne gère que l'alternance en apprentissage.
                ...(step === 4 ? { contractType: 'APPRENTICESHIP' as const } : {}),
                classId,
                step,
                missionTitle: employer.missionTitle,
                missionDescription: employer.missionDescription,
                contractInformations: {
                    followUpModality: 1,
                    numberOfTrainingOrganizationsInvolved: '1',
                    remainsAtNilCharge: true,
                    ...(employer.realizationAddress ? { realizationAddress: employer.realizationAddress } : {}),
                },
            },
        },
    };
}

export class FilizFolderService {
    private candidateEmployerService = new CandidateEmployerService();
    private alternantRepository = new AlternantRepository();
    private candidateService = new CandidateService();
    private filizService = new FilizService();

    // Entreprise du contrat du candidat : offre → besoin entreprise. Vide tant qu'aucun contrat n'est enregistré.
    private async resolveEmployer(candidate: Candidate): Promise<FilizEmployer> {
        if (!candidate.contract_offer_id) return {};
        const { offer, needsAnalysis } = await this.candidateEmployerService.loadContractSources(candidate);
        return extractFilizEmployer(offer, needsAnalysis);
    }

    async prepare(
        candidate: Candidate,
        classId: string,
        fileManager: FilizPersonInfos,
    ): Promise<FilizFolderPreparation> {
        const missing = missingFilizBasicFields(candidate);
        if (missing.length > 0) {
            return {
                ok: false,
                error: `Candidate is missing required fields for Filiz: ${missing.join(', ')}`,
                missing,
            };
        }
        if (!isAdult(candidate)) {
            return { ok: false, error: 'Candidate is a minor: Filiz folders are only created once they are 18' };
        }
        const employer = await this.resolveEmployer(candidate);
        const step = pickFilizStartStep(candidate, employer);
        return {
            ok: true,
            payload: buildFilizFolderPayload(candidate, employer, step, classId, fileManager),
            step,
            companySiret: step === 4 ? (employer.siret ?? null) : null,
        };
    }

    async create(candidateId: string, classId: string, fileManager: FilizPersonInfos): Promise<FilizFolderCreation> {
        const candidate = await this.candidateService.findById(candidateId);
        if (!candidate) return { ok: false, status: 404, error: `Candidate ${candidateId} not found` };
        if (candidate.filiz_folder_id) return { ok: true, folderId: candidate.filiz_folder_id };

        assertConsent(candidate, [ConsentType.DATA_SHARING], { mode: 'warn' }); // TODO flip to 'block' after backfill window
        const prepared = await this.prepare(candidate, classId, fileManager);
        if (!prepared.ok) return { ok: false, status: 422, error: prepared.error, missing: prepared.missing };

        const folderId = await this.filizService.createFolder(prepared.payload);
        if (!folderId) return { ok: false, status: 502, error: 'Filiz folder creation failed' };

        const updated = await this.candidateService.update(candidateId, { filiz_folder_id: folderId });
        if (!updated) {
            // Le dossier existe chez Filiz mais n'est pas rattaché : l'id est loggé pour rattrapage manuel.
            logger.error({ candidateId, folderId }, 'filiz folder created but candidate update failed');
            return { ok: false, status: 500, error: 'Failed to update candidate' };
        }
        try {
            await this.mirrorFolder(candidate, folderId, classId, prepared.step, prepared.companySiret);
        } catch (err) {
            // Le dossier et son rattachement existent ; la prochaine synchro Filiz recréera le miroir.
            logger.error({ err, candidateId, folderId }, 'filiz folder created but alternant mirror failed');
        }
        return { ok: true, folderId, step: prepared.step };
    }

    // Le miroir porte l'étape de démarrage et le SIRET, que la synchro ne peut pas relire chez Filiz.
    private async mirrorFolder(
        candidate: Candidate,
        folderId: string,
        classId: string,
        step: FilizStartStep,
        companySiret: string | null,
    ): Promise<void> {
        const filiz: AlternantFiliz = {
            folder_id: folderId,
            class_id: classId,
            degree_id: null,
            student_id: null,
            step,
            start_step: step,
            company_siret: companySiret,
            updated_at: null,
            synced_at: new Date(),
        };
        const unlinked = await this.alternantRepository.findUnlinkedByCandidateId(candidate._id);
        if (unlinked) {
            await this.alternantRepository.setFiliz(unlinked._id, filiz);
            return;
        }
        const { firstName, lastName, mailAddress } = mapCandidateToFilizBasics(candidate);
        await this.alternantRepository.create({
            first_name: firstName,
            last_name: lastName,
            session: '',
            session_id: null,
            email: mailAddress,
            candidate_id: candidate._id,
            company: null,
            linked_alternant_ids: [],
            filiz,
        });
    }
}
