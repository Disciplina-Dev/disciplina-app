import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { truncateMysql } from '../../../../test/helpers/db';
import { env } from '../../../config/env';
import { GoogleGmailService } from '../gmail.service';
import { sendSystemEmail } from '../system-mail';
import pool, { getPool } from '../../../db/mysql/connection';
import { syncWithRegion } from '../../../db/tenant';

// Boîte système par défaut (env.SYSTEM_MAIL_SENDER) dans les tests.
const SYSTEM_EMAIL = env.SYSTEM_MAIL_SENDER;

async function createUser(
    email: string,
    roleId: number,
    tokens: { access: string | null; refresh: string | null } = { access: null, refresh: null },
    target: typeof pool = pool,
): Promise<number> {
    const conn = await target.getConnection();
    try {
        const [result] = await conn.execute(
            'INSERT INTO users (email, first_name, last_name, password, role_id, permission_id, oauth_token, refresh_token) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [email, 'User', 'Test', 'pwd', roleId, 1, tokens.access, tokens.refresh],
        );
        return (result as any).insertId;
    } finally {
        conn.release();
    }
}

describe('sendSystemEmail', () => {
    let sendEmail: any;

    beforeEach(async () => {
        await truncateMysql();
        sendEmail = vi.spyOn(GoogleGmailService.prototype, 'sendEmail').mockResolvedValue(undefined as any);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('sends from the configured system mailbox when it is connected', async () => {
        await createUser(SYSTEM_EMAIL, 1, { access: 'access', refresh: 'refresh' });
        const commercialId = await createUser('commercial@test.local', 1, { access: 'a2', refresh: 'r2' });

        await sendSystemEmail({ to: 'rh@test.local', subject: 'AB', html: '<p>AB</p>' });

        expect(sendEmail).toHaveBeenCalledTimes(1);
        expect(sendEmail.mock.calls[0][0]).toEqual({ access_token: 'access', refresh_token: 'refresh' });
        expect(sendEmail.mock.calls[0][1].to).toBe('rh@test.local');
        expect(commercialId).toBeGreaterThan(0);
    });

    it('uses the Annemasse mailbox for the Annemasse tenant', async () => {
        const annemasseMailbox = 'system-annemasse@test.local';
        const previousAnnemasseMailbox = env.SYSTEM_MAIL_SENDER_ANNEMASSE;
        env.SYSTEM_MAIL_SENDER_ANNEMASSE = annemasseMailbox;
        const annemassePool = getPool('annemasse');
        try {
            await syncWithRegion('annemasse', async () => {
                // Les deux boîtes existent dans la base Annemasse : seule la boîte
                // dédiée au tenant doit être retenue (sinon le mail part de l'identité
                // Réunion, cf. #1297).
                await annemassePool.execute('DELETE FROM users WHERE email IN (?, ?)', [
                    SYSTEM_EMAIL,
                    annemasseMailbox,
                ]);
                await createUser(
                    SYSTEM_EMAIL,
                    1,
                    { access: 'reunion-access', refresh: 'reunion-refresh' },
                    annemassePool,
                );
                await createUser(
                    annemasseMailbox,
                    2,
                    { access: 'annemasse-access', refresh: 'annemasse-refresh' },
                    annemassePool,
                );

                await sendSystemEmail({ to: 'rh@annemasse.test', subject: 'AB', html: '<p>AB</p>' });
            });

            expect(sendEmail).toHaveBeenCalledTimes(1);
            expect(sendEmail.mock.calls[0][0]).toEqual({
                access_token: 'annemasse-access',
                refresh_token: 'annemasse-refresh',
            });
        } finally {
            env.SYSTEM_MAIL_SENDER_ANNEMASSE = previousAnnemasseMailbox;
            await annemassePool.execute('DELETE FROM users WHERE email IN (?, ?)', [SYSTEM_EMAIL, annemasseMailbox]);
        }
    });

    // Garde de non-régression : boîte système absente (compte supprimé, autre
    // tenant non configuré) → le mail doit encore partir, depuis le staff.
    it('falls back to a connected staff account when the system mailbox is missing', async () => {
        await createUser('rh@test.local', 2, { access: 'rh-access', refresh: 'rh-refresh' });

        await sendSystemEmail({ to: 'hr@test.local', subject: 'AB', html: '<p>AB</p>' });

        expect(sendEmail).toHaveBeenCalledTimes(1);
        expect(sendEmail.mock.calls[0][0]).toEqual({ access_token: 'rh-access', refresh_token: 'rh-refresh' });
    });

    it('falls back when the system mailbox has no Google token', async () => {
        await createUser(SYSTEM_EMAIL, 1);
        await createUser('commercial@test.local', 1, { access: 'c-access', refresh: null });

        await sendSystemEmail({ to: 'hr@test.local', subject: 'AB', html: '<p>AB</p>' });

        expect(sendEmail).toHaveBeenCalledTimes(1);
        expect(sendEmail.mock.calls[0][0]).toEqual({ access_token: 'c-access', refresh_token: undefined });
    });

    it('retries with another connected account when the system mailbox token is revoked', async () => {
        await createUser(SYSTEM_EMAIL, 1, { access: 'dead-access', refresh: 'dead-refresh' });
        await createUser('rh@test.local', 2, { access: 'live-access', refresh: 'live-refresh' });

        sendEmail.mockRejectedValueOnce(Object.assign(new Error('invalid_grant'), { code: 'invalid_grant' }));

        await sendSystemEmail({ to: 'hr@test.local', subject: 'AB', html: '<p>AB</p>' });

        expect(sendEmail).toHaveBeenCalledTimes(2);
        expect(sendEmail.mock.calls[1][0]).toEqual({ access_token: 'live-access', refresh_token: 'live-refresh' });
    });

    it('never throws when no account can send', async () => {
        await expect(
            sendSystemEmail({ to: 'hr@test.local', subject: 'AB', html: '<p>AB</p>' }),
        ).resolves.toBeUndefined();
        expect(sendEmail).not.toHaveBeenCalled();
    });
});
