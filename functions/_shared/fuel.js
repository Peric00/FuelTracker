export class FuelError extends Error {
    constructor(status, code) {
        super(code);
        this.status = status;
    }
}

export function fuelErrorResponse(error, headers) {
    return Response.json({ success: false, error: error.message }, { status: error.status, headers });
}

function entryFields(body) {
    const carId = body?.carId?.toString().trim();
    const liters = Number(body?.liters);
    const totalCost = Number(body?.totalCost);
    const date = body?.date?.toString().trim();

    if (!carId) throw new FuelError(400, "Bil måste anges.");
    if (!Number.isFinite(liters) || liters <= 0) {
        throw new FuelError(400, "Antal liter måste vara större än 0.");
    }
    if (!Number.isFinite(totalCost) || totalCost <= 0) {
        throw new FuelError(400, "Kostnaden måste vara större än 0.");
    }
    if (!date) throw new FuelError(400, "Datum måste anges.");
    return { carId, liters, totalCost, date };
}

export function isDate(date) {
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const parsed = new Date(date);
    return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === date;
}

const selectCar = "SELECT Id, Name FROM Cars WHERE Id = ? AND GroupId = ?";

function insertEntry(db, auth, fields, id, createdAt) {
    return db.prepare(`
        INSERT INTO FuelEntries (Id, GroupId, CarId, CarName, MemberId, Liters, TotalCost, Date, CreatedAt)
        SELECT ?, GroupId, Id, Name, ?, ?, ?, ?, ?
        FROM Cars WHERE Id = ? AND GroupId = ?
    `).bind(id, auth.memberId, fields.liters, fields.totalCost, fields.date, createdAt,
        fields.carId, auth.groupId);
}

async function savedEntry(db, auth, id) {
    const entry = await db.prepare(`
        SELECT Id AS id, CarId AS carId, CarName AS carName, Liters AS liters,
               TotalCost AS totalCost, Date AS date, CreatedAt AS createdAt
        FROM FuelEntries WHERE Id = ? AND GroupId = ? AND MemberId = ?
    `).bind(id, auth.groupId, auth.memberId).first();
    return entry && { ...entry, ...auth };
}

async function replay(db, auth, operationId, payload) {
    const operation = await db.prepare(`
        SELECT EntryId, Payload FROM JarvisFuelOperations
        WHERE GroupId = ? AND MemberId = ? AND OperationId = ?
    `).bind(auth.groupId, auth.memberId, operationId).first();
    if (!operation) return null;
    if (payload !== null && operation.Payload !== payload) throw new FuelError(409, "operation_conflict");
    const entry = await savedEntry(db, auth, operation.EntryId);
    if (!entry) throw new FuelError(410, "entry_deleted");
    return entry;
}

export async function getFuelReceipt(db, auth, operationId) {
    const entry = await replay(db, auth, operationId, null);
    if (!entry) throw new FuelError(404, "operation_missing");
    return entry;
}

export async function saveFuelEntry(db, auth, body, operationId = null) {
    const fields = entryFields(body);
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const insert = insertEntry(db, auth, fields, id, createdAt);
    if (operationId === null) {
        const car = await db.prepare(selectCar).bind(fields.carId, auth.groupId).first();
        if (!car) throw new FuelError(404, "Den valda bilen kunde inte hittas i gruppen.");
        const result = await insert.run();
        if (result.meta.changes !== 1) throw new FuelError(404, "Bilen finns inte längre i gruppen.");
        return { ...fields, groupId: auth.groupId, memberId: auth.memberId,
            memberName: auth.memberName, id, createdAt, carName: car.Name };
    }

    if (typeof body.carId !== "string" || body.carId.length > 100 ||
        typeof body.liters !== "number" || typeof body.totalCost !== "number" ||
        !isDate(fields.date)) throw new FuelError(400, "invalid_fields");

    const payload = JSON.stringify(fields);
    const existing = await replay(db, auth, operationId, payload);
    if (existing) return existing;

    const recordOperation = db.prepare(`
        INSERT INTO JarvisFuelOperations (GroupId, MemberId, OperationId, Payload, EntryId)
        SELECT GroupId, MemberId, ?, ?, Id FROM FuelEntries
        WHERE Id = ? AND GroupId = ? AND MemberId = ?
    `).bind(operationId, payload, id, auth.groupId, auth.memberId);
    try {
        const [result] = await db.batch([insert, recordOperation]);
        if (result.meta.changes !== 1) throw new FuelError(404, "unknown_car");
    } catch (error) {
        if (error instanceof FuelError) throw error;
        const concurrent = await replay(db, auth, operationId, payload);
        if (concurrent) return concurrent;
        throw error;
    }
    const entry = await savedEntry(db, auth, id);
    if (!entry) throw new FuelError(410, "entry_deleted");
    return entry;
}

