import express, { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../middleware/auth';
import { requireRoles } from '../middleware/roleGuard';
import {
    listTemplates,
    createTemplate,
    updateTemplate,
    deleteTemplate,
    uploadAttachments,
    deleteAttachment,
    resolveAttachments,
    getSignature,
    putSignature,
    deleteSignature,
    getCommercialSignature,
    putCommercialSignature,
} from './controller';
import { MAX_TEMPLATE_ATTACHMENTS } from '../../services/MailTemplateService';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

export const router: Router = Router();

const access = [authenticate, requireRoles('AD', 'GESTION', 'RH', 'COMMERCIAL', 'PEDA')];
const json = express.json({ limit: '2mb' });

// Signature commerciale textuelle (section ajoutée au mail AB à signer) — par user commercial.
router.get('/commercial-signature', ...access, getCommercialSignature);
router.put('/commercial-signature', ...access, json, putCommercialSignature);

// Signature (une par user + scope) — déclarée avant '/:id' pour ne pas être captée comme un id.
router.get('/signature', ...access, getSignature);
router.put('/signature', ...access, upload.single('file'), putSignature);
router.delete('/signature', ...access, deleteSignature);

// Modèles
router.get('/', ...access, listTemplates);
router.post('/', ...access, json, createTemplate);
router.put('/:id', ...access, json, updateTemplate);
router.delete('/:id', ...access, deleteTemplate);

// Pièces jointes (0..n par modèle)
router.post('/:id/attachments', ...access, upload.array('files', MAX_TEMPLATE_ATTACHMENTS), uploadAttachments);
router.get('/:id/attachments', ...access, resolveAttachments);
router.delete('/:id/attachments/:attachmentId', ...access, deleteAttachment);
