import express, { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { requireRoles } from '../middleware/roleGuard';
import { getConfig, putSheet, deleteSheet, getDraftHour, putDraftHour, runNow } from './controller';
import { getCalendarEvents, syncCalendar } from './calendar';
import { getFormateurDrive, putFormateurDrive } from './formateurDrive';

export const router: Router = Router();

const access = [authenticate, requireRoles('AD', 'GESTION', 'PEDA')];
const json = express.json({ limit: '256kb' });

// Sheet d'absences du Peda connecté
router.get('/config', ...access, getConfig);
router.put('/config/sheet', ...access, json, putSheet);
router.delete('/config/sheet', ...access, deleteSheet);

// Heure globale du job quotidien
router.get('/config/hour', ...access, getDraftHour);
router.put('/config/hour', ...access, json, putDraftHour);

// Déclenchement manuel du job (tous les Pedas)
router.post('/run', ...access, runNow);

// Agenda Google du Peda : lecture réconciliée + synchronisation des SA
router.get('/calendar/events', ...access, getCalendarEvents);
router.post('/calendar/sync', ...access, json, syncCalendar);

// Stockage des documents formateurs : propriétaires ordonnés + état Google.
// L'écran dédié (AUDIT_FORMATEUR.md §3.8) consommera ces deux routes.
router.get('/formateur-drive', ...access, getFormateurDrive);
router.put('/formateur-drive', ...access, json, putFormateurDrive);
