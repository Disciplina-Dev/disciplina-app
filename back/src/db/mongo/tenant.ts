import type { Connection, Model } from 'mongoose';
import mongoose from 'mongoose';
import { getRegion } from '../tenant';
import type { Region } from '../../types/tenant';
import { CandidateAvatarModel, CandidateModel } from './schemas/candidate.schema';
import { NeedsAnalysisModel } from './schemas/needsAnalysis.schema';
import { OfferHistoryModel, OfferModel } from './schemas/offer.schema';
import { KpiModel } from './schemas/kpi.schema';
import { NotificationModel } from './schemas/notification.schema';
import { MailSignatureModel, MailTemplateModel } from './schemas/mailTemplate.schema';
import { CommercialSignatureModel } from './schemas/commercialSignature.schema';
import { CandidateHistoryModel } from './schemas/candidateHistory.schema';
import { AlternantModel } from './schemas/alternant.schema';
import { AlternantSequenceModel } from './schemas/alternant-sequence.schema';
import { FilizClassModel, FilizDegreeModel } from './schemas/filizReference.schema';
import { RuptureModel } from './schemas/rupture.schema';
import { SessionModel } from './schemas/session.schema';
import { SeanceModel } from './schemas/seance.schema';
import { EmargementModel } from './schemas/emargement.schema';
import { EmargementHistoryModel } from './schemas/emargementHistory.schema';
import { FormateurModel } from './schemas/formateur.schema';
import { FormateurHistoryModel } from './schemas/formateurHistory.schema';
import { FormateurAvailabilityModel } from './schemas/formateurAvailability.schema';
import { FormateurDocumentModel } from './schemas/formateurDocument.schema';
import { FormateurDriveConfigModel } from './schemas/formateurDriveConfig.schema';
import { AbDriveConfigModel } from './schemas/abDriveConfig.schema';
import { DriveFolderConfigModel } from './schemas/driveFolderConfig.schema';
import { QuestionnaireAttemptModel, QuestionnaireModel } from './schemas/questionnaire.schema';
import { getAnnemasseConnection } from './connection';

function tenantConnection(region: Region): Connection {
    return region === 'annemasse' ? getAnnemasseConnection() : mongoose.connection;
}

function modelOn<T>(region: Region, source: Model<T>): Model<T> {
    if (region === 'reunion') return source;
    const conn = tenantConnection(region);
    const existing = conn.models[source.modelName];
    return (existing as Model<T> | undefined) ?? conn.model<T>(source.modelName, source.schema);
}

export function getModels() {
    const region = getRegion();
    return {
        Candidate: modelOn(region, CandidateModel),
        CandidateAvatar: modelOn(region, CandidateAvatarModel),
        NeedsAnalysis: modelOn(region, NeedsAnalysisModel),
        Offer: modelOn(region, OfferModel),
        OfferHistory: modelOn(region, OfferHistoryModel),
        Kpi: modelOn(region, KpiModel),
        Notification: modelOn(region, NotificationModel),
        MailTemplate: modelOn(region, MailTemplateModel),
        MailSignature: modelOn(region, MailSignatureModel),
        CommercialSignature: modelOn(region, CommercialSignatureModel),
        CandidateHistory: modelOn(region, CandidateHistoryModel),
        Alternant: modelOn(region, AlternantModel),
        AlternantSequence: modelOn(region, AlternantSequenceModel),
        FilizDegree: modelOn(region, FilizDegreeModel),
        FilizClass: modelOn(region, FilizClassModel),
        Rupture: modelOn(region, RuptureModel),
        Session: modelOn(region, SessionModel),
        Seance: modelOn(region, SeanceModel),
        Emargement: modelOn(region, EmargementModel),
        EmargementHistory: modelOn(region, EmargementHistoryModel),
        Formateur: modelOn(region, FormateurModel),
        FormateurHistory: modelOn(region, FormateurHistoryModel),
        FormateurAvailability: modelOn(region, FormateurAvailabilityModel),
        FormateurDocument: modelOn(region, FormateurDocumentModel),
        FormateurDriveConfig: modelOn(region, FormateurDriveConfigModel),
        AbDriveConfig: modelOn(region, AbDriveConfigModel),
        DriveFolderConfig: modelOn(region, DriveFolderConfigModel),
        Questionnaire: modelOn(region, QuestionnaireModel),
        QuestionnaireAttempt: modelOn(region, QuestionnaireAttemptModel),
    };
}

export type TenantModels = ReturnType<typeof getModels>;
