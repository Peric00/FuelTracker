CREATE TABLE IF NOT EXISTS JarvisFuelCredentials (
    TokenHash TEXT PRIMARY KEY,
    MemberId TEXT NOT NULL,
    GroupId TEXT NOT NULL,
    Scope TEXT NOT NULL CHECK (Scope IN ('read', 'write')),
    ExpiresAt TEXT NOT NULL,
    RevokedAt TEXT
);

CREATE TABLE IF NOT EXISTS JarvisFuelOperations (
    GroupId TEXT NOT NULL,
    MemberId TEXT NOT NULL,
    OperationId TEXT NOT NULL UNIQUE,
    Payload TEXT NOT NULL,
    EntryId TEXT NOT NULL,
    PRIMARY KEY (GroupId, MemberId, OperationId)
);
