import { randomUUID } from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../../config/env';
import { getModels } from '../../../db/mongo/tenant';
import pool from '../../../db/mysql/connection';
import { GoogleDriveService } from '../../../external/google/drive.service';
import { FormateurHistoryRepository } from '../../../repositories/mongo/FormateurHistoryRepository';
import {
    MAX_DOCUMENT_BYTES_PER_FORMATEUR,
    MAX_DOCUMENTS_PER_FORMATEUR,
} from '../../../services/FormateurDocumentService';
import { formateurDriveConfigService } from '../../../services/FormateurDriveConfigService';
import { mintAuthCookies } from '../../../../test/helpers/auth';
import { truncateMysql } from '../../../../test/helpers/db';

const API = `http://localhost:${env.API_PORT}`;
const STRONG_PASSWORD = 'Formateur2026!a';
const PDF = Buffer.from('%PDF-1.4 contenu de test');

function pedaAuth() {
    return mintAuthCookies({ id: 1, email: 'peda@test.local', role: 'PEDA', permission: 'EMPLOYEE' });
}

function formateurAuth(userId: number) {
    return mintAuthCookies({ id: userId, email: 'formateur@test.local', role: 'FORMATEUR', permission: 'EMPLOYEE' });
}

type Auth = ReturnType<typeof pedaAuth>;

function headers(auth: Auth, json = false): Record<string, string> {
    return {
        ...(json ? { 'Content-Type': 'application/json' } : {}),
        Cookie: auth.cookieHeader,
        'x-csrf-token': auth.csrfHeader,
    };
}

async function call(
    method: string,
    path: string,
    body?: Record<string, unknown>,
): Promise<{ status: number; body: any }> {
    const response = await fetch(`${API}/api/formateurs${path}`, {
        method,
        headers: headers(pedaAuth(), body !== undefined),
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function formateurCall(
    method: string,
    path: string,
    auth: Auth,
    body?: Record<string, unknown>,
): Promise<{ status: number; body: any }> {
    const response = await fetch(`${API}/api/formateur${path}`, {
        method,
        headers: headers(auth, body !== undefined),
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function pedaCall(
    method: string,
    path: string,
    body?: Record<string, unknown>,
    auth: Auth = pedaAuth(),
): Promise<{ status: number; body: any }> {
    const response = await fetch(`${API}/api/peda${path}`, {
        method,
        headers: headers(auth, body !== undefined),
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
}

function uploadForm(auth: Auth, content: Buffer, name: string, type = 'application/pdf'): Promise<Response> {
    const form = new FormData();
    form.append('file', new Blob([content], { type }), name);
    return fetch(`${API}/api/formateur/documents`, {
        method: 'POST',
        headers: headers(auth),
        body: form,
    });
}

async function createFormateur(overrides: Record<string, unknown> = {}) {
    const suffix = randomUUID().slice(0, 8);
    const { status, body } = await call('POST', '/', {
        name: 'Marie Formatrice',
        email: `marie.${suffix}@test.local`,
        ...overrides,
    });
    expect(status).toBe(201);
    return body.formateur as { id: string; name: string; email: string; account: { userId: number | null } };
}

/** Fiche dotée d'un compte de connexion, comme la crée le Peda depuis la fiche. */
async function withAccount() {
    const formateur = await createFormateur();
    const { status, body } = await call('POST', `/${formateur.id}/account`, { password: STRONG_PASSWORD });
    expect(status).toBe(201);
    return body.formateur as typeof formateur & { account: { userId: number } };
}

/** Compte Peda connecté à Google : le propriétaire de stockage des documents. */
/** Compte staff connecté à Google : propriétaire de stockage des documents. */
async function seedStaffUser(roleId = 3): Promise<number> {
    const conn = await pool.getConnection();
    try {
        const [result] = await conn.execute(
            'INSERT INTO users (email, first_name, last_name, password, role_id, permission_id, oauth_token, refresh_token) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [
                `drive-owner-${randomUUID()}@test.local`,
                'Peda',
                'Stockage',
                'x',
                roleId,
                1,
                'access-token',
                'refresh-token',
            ],
        );
        return (result as { insertId: number }).insertId;
    } finally {
        conn.release();
    }
}

const seedStorageOwner = (): Promise<number> => seedStaffUser(3);

/** Dossier parent configuré par le Peda : les dossiers des formateurs y sont créés. */
async function configureStorageRoot(rootFolderId = 'root-folder-id'): Promise<void> {
    await formateurDriveConfigService.saveConfig({ ownerUserIds: [], rootFolderId });
}

/** Drive simulé : la frontière de mock autorisée est `src/external/*`. */
function fakeDrive(overrides: Record<string, unknown> = {}) {
    return {
        findFolder: vi.fn().mockResolvedValue({ id: 'folder-disc-1', webViewLink: 'https://drive.test/f' }),
        createFolder: vi.fn().mockResolvedValue({ id: 'folder-disc-2', webViewLink: 'https://drive.test/c' }),
        uploadFile: vi.fn().mockResolvedValue({ id: 'drive-file-1', webViewLink: 'https://drive.test/file' }),
        downloadFile: vi.fn().mockResolvedValue({ buffer: PDF, mimeType: 'application/pdf' }),
        deleteFile: vi.fn().mockResolvedValue(undefined),
        ...overrides,
    };
}

function mockDrive(overrides: Record<string, unknown> = {}) {
    const drive = fakeDrive(overrides);
    vi.spyOn(GoogleDriveService, 'fromTokens').mockReturnValue(drive as any);
    return drive;
}

beforeEach(async () => {
    await truncateMysql();
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('espace formateur — mes documents', () => {
    it('configure le compte de stockage depuis le Peda', async () => {
        const owner = await seedStorageOwner();

        const updated = await pedaCall('PUT', '/formateur-drive', {
            ownerUserIds: [owner],
            rootFolderId: 'root-folder-id',
        });
        expect(updated.status).toBe(200);
        expect(updated.body).toMatchObject({ ownerUserIds: [owner], rootFolderId: 'root-folder-id' });
        expect(updated.body.owners[0]).toMatchObject({ id: owner, googleConnected: true });
        expect(updated.body.availableOwners).toEqual(
            expect.arrayContaining([expect.objectContaining({ id: owner, googleConnected: true })]),
        );

        const read = await pedaCall('GET', '/formateur-drive');
        expect(read.body.rootFolderId).toBe('root-folder-id');

        const invalid = await pedaCall('PUT', '/formateur-drive', { ownerUserIds: [999_999] });
        expect(invalid.status).toBe(400);

        // Seuls les rôles Peda / AD / Gestion peuvent héberger les documents.
        const rh = await seedStaffUser(2);
        const notEligible = await pedaCall('PUT', '/formateur-drive', {
            ownerUserIds: [rh],
            rootFolderId: 'root-folder-id',
        });
        expect(notEligible.status).toBe(400);

        // La route est réservée au staff : un formateur n'y accède pas.
        const forbidden = await pedaCall(
            'GET',
            '/formateur-drive',
            undefined,
            mintAuthCookies({ id: 42, email: 'f@test.local', role: 'FORMATEUR', permission: 'EMPLOYEE' }),
        );
        expect(forbidden.status).toBe(403);
    });

    it('dépose un document dans le Drive du compte Peda et le liste', async () => {
        await seedStorageOwner();
        await configureStorageRoot();
        const formateur = await withAccount();
        const auth = formateurAuth(formateur.account.userId);
        const drive = mockDrive();

        const response = await uploadForm(auth, PDF, 'Contrat : formation.pdf');
        expect(response.status).toBe(201);
        const created = (await response.json()) as { document: any };
        // Le nom est assaini (caractère interdit retiré) et le type vient de l'extension.
        expect(created.document).toMatchObject({
            name: 'Contrat formation.pdf',
            mimeType: 'application/pdf',
            size: PDF.length,
            uploadedBy: 'formateur',
        });
        expect(drive.uploadFile).toHaveBeenCalledWith('Contrat formation.pdf', 'application/pdf', PDF, 'folder-disc-1');
        // Le dossier du formateur est créé directement sous le dossier configuré
        // par le Peda : plus de dossier intermédiaire « Formateurs ».
        expect(drive.findFolder).toHaveBeenCalledWith(`Marie Formatrice (${formateur.email})`, 'root-folder-id');
        expect(drive.findFolder).not.toHaveBeenCalledWith('Formateurs', expect.anything());

        const fiche = await getModels().Formateur.findById(formateur.id).lean();
        expect((fiche as any)?.drive_folder_id).toBe('folder-disc-1');

        const list = await formateurCall('GET', '/documents', auth);
        expect(list.status).toBe(200);
        expect(list.body.documents).toHaveLength(1);
        expect(list.body.documents[0].name).toBe('Contrat formation.pdf');
        expect(list.body.quota).toMatchObject({ count: 1, maxCount: MAX_DOCUMENTS_PER_FORMATEUR });

        const history = await new FormateurHistoryRepository().findByFormateur(formateur.id);
        expect(history.some((entry) => entry.action === 'document_uploaded')).toBe(true);
    });

    it('sert le téléchargement par le backend, en pièce jointe', async () => {
        await seedStorageOwner();
        await configureStorageRoot();
        const formateur = await withAccount();
        const auth = formateurAuth(formateur.account.userId);
        mockDrive();

        const created = (await (await uploadForm(auth, PDF, 'Attestation.pdf')).json()) as { document: any };
        const response = await fetch(`${API}/api/formateur/documents/${created.document.id}/download`, {
            headers: headers(auth),
        });

        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('application/pdf');
        expect(response.headers.get('content-disposition')).toContain('attachment');
        expect(response.headers.get('content-disposition')).toContain('Attestation.pdf');
        expect(Buffer.from(await response.arrayBuffer()).equals(PDF)).toBe(true);
    });

    it('ne laisse pas un formateur lire ni supprimer le document d’un autre', async () => {
        await seedStorageOwner();
        await configureStorageRoot();
        const first = await withAccount();
        const second = await withAccount();
        mockDrive();

        const created = (await (await uploadForm(formateurAuth(first.account.userId), PDF, 'Perso.pdf')).json()) as {
            document: any;
        };

        const stolenDownload = await fetch(`${API}/api/formateur/documents/${created.document.id}/download`, {
            headers: headers(formateurAuth(second.account.userId)),
        });
        expect(stolenDownload.status).toBe(404);

        const stolenDelete = await formateurCall(
            'DELETE',
            `/documents/${created.document.id}`,
            formateurAuth(second.account.userId),
        );
        expect(stolenDelete.status).toBe(404);
    });

    it('refuse un format non autorisé et un fichier trop volumineux', async () => {
        await seedStorageOwner();
        const formateur = await withAccount();
        const auth = formateurAuth(formateur.account.userId);
        mockDrive();

        const executable = await uploadForm(auth, Buffer.from('MZ'), 'virus.exe', 'application/octet-stream');
        expect(executable.status).toBe(415);
        expect((await executable.json()) as any).toMatchObject({ code: 'unsupported_type' });

        const tooLarge = await uploadForm(auth, Buffer.alloc(21 * 1024 * 1024), 'scan.pdf');
        expect(tooLarge.status).toBe(413);
        expect((await tooLarge.json()) as any).toMatchObject({ code: 'file_too_large' });
    });

    it('refuse un dépôt quand le volume du quota est atteint', async () => {
        await seedStorageOwner();
        const formateur = await withAccount();
        const auth = formateurAuth(formateur.account.userId);
        mockDrive();

        await getModels().FormateurDocument.create({
            _id: randomUUID(),
            formateur_id: formateur.id,
            name: 'Archive.pdf',
            mime_type: 'application/pdf',
            size: MAX_DOCUMENT_BYTES_PER_FORMATEUR,
            drive_file_id: 'drive-file-archive',
            drive_folder_id: 'folder-disc-1',
            uploaded_by: 'formateur',
            uploaded_by_user_id: null,
            created_at: new Date(),
            deleted_at: null,
        });

        const response = await uploadForm(auth, PDF, 'Nouveau.pdf');
        expect(response.status).toBe(409);
        expect((await response.json()) as any).toMatchObject({ code: 'quota_exceeded' });
    });

    it('répond 503 quand aucun compte de stockage n’est connecté à Google', async () => {
        const formateur = await withAccount();
        const auth = formateurAuth(formateur.account.userId);
        // Aucun compte staff connecté : le repli sur un compte Peda ne trouve rien.
        vi.spyOn(GoogleDriveService, 'fromTokens');

        const response = await uploadForm(auth, PDF, 'Orphelin.pdf');
        expect(response.status).toBe(503);
        expect((await response.json()) as any).toMatchObject({ code: 'drive_unavailable' });
        expect(GoogleDriveService.fromTokens).not.toHaveBeenCalled();
    });

    it('répond 503 tant que le dossier de stockage n’est pas configuré', async () => {
        await seedStorageOwner();
        const formateur = await withAccount();
        const auth = formateurAuth(formateur.account.userId);
        const drive = mockDrive();

        const response = await uploadForm(auth, PDF, 'Sans dossier.pdf');
        expect(response.status).toBe(503);
        const body = (await response.json()) as { code: string; error: string };
        expect(body.code).toBe('drive_unavailable');
        expect(body.error).toContain('n’est pas configuré');
        // Aucun dossier n'est créé à la racine du Drive du propriétaire.
        expect(drive.createFolder).not.toHaveBeenCalled();
    });

    it('bascule sur le propriétaire suivant quand le jeton Google est mort', async () => {
        const firstOwner = await seedStorageOwner();
        const secondOwner = await seedStorageOwner();
        await formateurDriveConfigService.saveConfig({
            ownerUserIds: [firstOwner, secondOwner],
            rootFolderId: 'root-folder-id',
        });

        const formateur = await withAccount();
        const auth = formateurAuth(formateur.account.userId);

        const authError = Object.assign(new Error('invalid_grant'), {
            code: 403,
            response: { status: 403, data: { error: 'invalid_grant' } },
        });
        const broken = fakeDrive({
            findFolder: vi.fn().mockRejectedValue(authError),
            createFolder: vi.fn().mockRejectedValue(authError),
            uploadFile: vi.fn().mockRejectedValue(authError),
        });
        const working = fakeDrive();
        const fromTokens = vi
            .spyOn(GoogleDriveService, 'fromTokens')
            .mockReturnValueOnce(broken as any)
            .mockReturnValueOnce(working as any);

        const response = await uploadForm(auth, PDF, 'Bascule.pdf');
        expect(response.status).toBe(201);
        expect(fromTokens).toHaveBeenCalledTimes(2);
        expect(working.uploadFile).toHaveBeenCalled();
    });

    it('suffixe un second fichier portant le même nom', async () => {
        await seedStorageOwner();
        await configureStorageRoot();
        const formateur = await withAccount();
        const auth = formateurAuth(formateur.account.userId);
        mockDrive();

        await uploadForm(auth, PDF, 'Compte rendu.pdf');
        const second = (await (await uploadForm(auth, PDF, 'Compte rendu.pdf')).json()) as { document: any };

        expect(second.document.name).toBe('Compte rendu (2).pdf');
        const list = await formateurCall('GET', '/documents', auth);
        expect(list.body.documents.map((document: { name: string }) => document.name)).toEqual([
            'Compte rendu (2).pdf',
            'Compte rendu.pdf',
        ]);
    });

    it('répond 410 quand le fichier a disparu du Drive', async () => {
        await seedStorageOwner();
        await configureStorageRoot();
        const formateur = await withAccount();
        const auth = formateurAuth(formateur.account.userId);
        mockDrive();

        const created = (await (await uploadForm(auth, PDF, 'Fantome.pdf')).json()) as { document: any };

        const notFound = Object.assign(new Error('File not found'), { code: 404 });
        vi.spyOn(GoogleDriveService, 'fromTokens').mockReturnValue(
            fakeDrive({ downloadFile: vi.fn().mockRejectedValue(notFound) }) as any,
        );

        const response = await fetch(`${API}/api/formateur/documents/${created.document.id}/download`, {
            headers: headers(auth),
        });
        expect(response.status).toBe(410);
        expect((await response.json()) as any).toMatchObject({ code: 'file_missing' });
    });

    it('supprime logiquement le document et le retire du Drive', async () => {
        await seedStorageOwner();
        await configureStorageRoot();
        const formateur = await withAccount();
        const auth = formateurAuth(formateur.account.userId);
        const drive = mockDrive();

        const created = (await (await uploadForm(auth, PDF, 'A-supprimer.pdf')).json()) as { document: any };

        const removed = await formateurCall('DELETE', `/documents/${created.document.id}`, auth);
        expect(removed.status).toBe(204);
        expect(drive.deleteFile).toHaveBeenCalledWith('drive-file-1');

        const list = await formateurCall('GET', '/documents', auth);
        expect(list.body.documents).toHaveLength(0);

        const history = await new FormateurHistoryRepository().findByFormateur(formateur.id);
        expect(history.some((entry) => entry.action === 'document_deleted')).toBe(true);
    });
});
