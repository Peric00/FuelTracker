async function bearerHash(request) {
    const authHeader = request.headers.get("Authorization");

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return null;
    }

    const token = authHeader.substring(7).trim();

    if (!token) {
        return null;
    }

    const tokenData = new TextEncoder().encode(token);

    const tokenBuffer = await crypto.subtle.digest(
        "SHA-256",
        tokenData
    );

    return Array
        .from(new Uint8Array(tokenBuffer))
        .map(b => b.toString(16).padStart(2, "0"))
        .join("");
}

export async function authenticateMember(request, db) {
    const tokenHash = await bearerHash(request);
    if (!tokenHash) return null;

    const member = await db
        .prepare(`
            SELECT
                Members.Id AS MemberId,
                Members.Name AS MemberName,
                Members.GroupId AS GroupId,
                Groups.Name AS GroupName,
                Groups.JoinCode AS JoinCode
            FROM Members
            INNER JOIN Groups
                ON Groups.Id = Members.GroupId
            WHERE Members.TokenHash = ?
            LIMIT 1
        `)
        .bind(tokenHash)
        .first();

    if (!member) {
        return null;
    }

    return {
        memberId: member.MemberId,
        memberName: member.MemberName,
        groupId: member.GroupId,
        groupName: member.GroupName,
        joinCode: member.JoinCode
    };
}

export async function authenticateIntegration(request, db, scope) {
    const hash = await bearerHash(request);
    if (!hash) return null;

    const member = await db.prepare(`
        SELECT Members.Id AS memberId, Members.GroupId AS groupId,
               Members.Name AS memberName
        FROM JarvisFuelCredentials AS c
        JOIN Members ON Members.Id = c.MemberId AND Members.GroupId = c.GroupId
        JOIN Groups ON Groups.Id = Members.GroupId
        WHERE c.TokenHash = ? AND c.Scope = ? AND c.RevokedAt IS NULL
          AND c.ExpiresAt > ?
    `).bind(hash, scope, new Date().toISOString()).first();
    return member ?? null;
}
