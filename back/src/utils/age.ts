/** Âge atteint aujourd'hui, calculé depuis la date de naissance. */
export function computeAge(dateOfBirth?: Date | string | null): number | undefined {
    if (!dateOfBirth) return undefined;
    const dob = new Date(dateOfBirth);
    if (Number.isNaN(dob.getTime())) return undefined;
    const now = new Date();
    let age = now.getFullYear() - dob.getFullYear();
    const m = now.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age--;
    return age >= 0 ? age : undefined;
}

/** Date à laquelle un candidat né aurait exactement `years` ans aujourd'hui. */
export function yearsAgo(years: number): Date {
    const d = new Date();
    d.setFullYear(d.getFullYear() - years);
    return d;
}

/**
 * Condition Mongo sur l'âge d'un candidat (bornes incluses, chacune optionnelle).
 *
 * L'âge fait foi depuis la date de naissance (toujours à jour) ; `identity.age`
 * n'est que le repli des fiches héritées sans date de naissance. Une seule borne
 * suffit : le formulaire AB permet de ne saisir que l'âge minimum ou maximum.
 */
export function ageRangeCondition(ageMin?: number | null, ageMax?: number | null): Record<string, unknown> | null {
    if (ageMin == null && ageMax == null) return null;
    const dobCondition: Record<string, Date> = {};
    const ageCondition: Record<string, number> = {};
    if (ageMin != null) {
        // âge >= ageMin → né au plus tard il y a ageMin ans
        dobCondition.$lte = yearsAgo(ageMin);
        ageCondition.$gte = ageMin;
    }
    if (ageMax != null) {
        // âge <= ageMax → né au plus tôt il y a (ageMax + 1) ans + 1 jour
        const earliest = yearsAgo(ageMax + 1);
        earliest.setDate(earliest.getDate() + 1);
        dobCondition.$gte = earliest;
        ageCondition.$lte = ageMax;
    }
    return {
        $or: [
            { 'identity.date_of_birth': dobCondition },
            { 'identity.date_of_birth': null, 'identity.age': ageCondition },
        ],
    };
}
