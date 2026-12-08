import express, { Router } from 'express';
import { authenticateAny } from '../middleware/auth';
import { requireRoles } from '../middleware/roleGuard';
import { calendar, createAvailability, deleteAvailability, listAvailability, me } from './controller';

export const router: Router = express.Router();

// Le formateur est un contact externe : `authenticate()` le refuse partout
// ailleurs. Ici `authenticateAny()` ouvre la porte, `requireRoles('FORMATEUR')`
// la referme sur les seuls comptes d'intervenants.
const access = [authenticateAny, requireRoles('FORMATEUR')];
const json = express.json({ limit: '32kb' });

router.get('/me', ...access, me);
// Planning personnel : la fiche est résolue par la session, la fenêtre est bornée
// à un an côté service.
router.get('/calendar', ...access, calendar);
// Indisponibilités : journées entières, bornes incluses.
router.get('/availability', ...access, listAvailability);
router.post('/availability', ...access, json, createAvailability);
router.delete('/availability/:id', ...access, deleteAvailability);
