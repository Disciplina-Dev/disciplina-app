import { describe, it, expect } from 'vitest';
import { buildNewAbNotificationEmail } from '../abNotificationTemplate';
import { syncWithRegion } from '../../db/tenant';

const baseInput = {
    companyName: 'Boulangerie du Parc',
    offerCount: 2,
    analysisId: 'ab-123',
    frontendBaseUrl: 'https://app-reunion.disciplina.re',
    recipientName: 'Céline Boyer',
};

describe('buildNewAbNotificationEmail', () => {
    it('uses the Réunion brand when the ALS carries the Réunion tenant', () => {
        const email = syncWithRegion('reunion', () => buildNewAbNotificationEmail(baseInput));

        expect(email.subject).toBe('Nouvelle Analyse du Besoin — Boulangerie du Parc');
        expect(email.html).toContain('background: #1130A7');
        expect(email.html).toContain("L'équipe DISCIPLINA");
        expect(email.html).toContain('Bonjour Céline Boyer,');
        expect(email.html).toContain('https://app-reunion.disciplina.re/rh/matching?needsAnalysis=ab-123');
        expect(email.html).not.toContain('DISCIPLINA ANNEMASSE');
    });

    it('uses the Annemasse brand and signature in the Annemasse tenant', () => {
        const email = syncWithRegion('annemasse', () => buildNewAbNotificationEmail(baseInput));

        expect(email.html).toContain('background: #60207E');
        expect(email.html).toContain("L'équipe DISCIPLINA ANNEMASSE");
        expect(email.text).toContain("L'équipe DISCIPLINA ANNEMASSE");
        expect(email.html).not.toContain('#1130A7');
    });

    it('escapes user-controlled values and survives a trailing slash on the base URL', () => {
        const email = buildNewAbNotificationEmail({
            ...baseInput,
            companyName: '<script>alert(1)</script>',
            recipientName: '<b>RH</b>',
            frontendBaseUrl: 'https://app-reunion.disciplina.re/',
            region: 'reunion',
        });

        expect(email.html).not.toContain('<script>');
        expect(email.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(email.html).toContain('Bonjour &lt;b&gt;RH&lt;/b&gt;,');
        // Le libellé texte ne contient pas de HTML : le nom d'origine y reste lisible.
        expect(email.text).toContain('<script>alert(1)</script>');
        expect(email.html).toContain('https://app-reunion.disciplina.re/rh/matching?needsAnalysis=ab-123');
    });
});
