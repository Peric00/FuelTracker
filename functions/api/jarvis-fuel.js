import { authenticateIntegration } from "../_shared/auth.js";
import { FuelError, fuelErrorResponse, getFuelReceipt, isDate, saveFuelEntry } from "../_shared/fuel.js";

function operationId(request) {
    const operation = request.headers.get("Idempotency-Key");
    if (!operation || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(operation)) {
        throw new FuelError(400, "invalid_operation");
    }
    return operation;
}

function receipt(entry) {
    const { id, carId, carName, date, liters, totalCost } = entry;
    return { fuelEntry: { id, carId, carName, date, liters, totalCost } };
}

async function run(context, scope, handler) {
    const headers = { "Cache-Control": "no-store" };
    try {
        const auth = await authenticateIntegration(context.request, context.env.DB, scope);
        if (!auth) throw new FuelError(401, "unauthorized");
        if (scope === "write" && (
            context.request.headers.get("X-FuelTracker-Member") !== auth.memberId ||
            context.request.headers.get("X-FuelTracker-Group") !== auth.groupId
        )) throw new FuelError(403, "membership_mismatch");
        return Response.json({ success: true, ...await handler(context.env.DB, auth) }, { headers });
    } catch (error) {
        return fuelErrorResponse(error instanceof FuelError ? error : new FuelError(500, "server_error"), headers);
    }
}

export function onRequestGet(context) {
    const params = new URL(context.request.url).searchParams;
    if (params.get("view") === "receipt") {
        return run(context, "write", async (db, auth) =>
            receipt(await getFuelReceipt(db, auth, operationId(context.request))));
    }
    return run(context, "read", async (db, auth) => {
        if (params.get("view") === "cars") {
            const cars = await db.prepare(`
                SELECT Id AS id, Name AS name, RegistrationNumber AS registration
                FROM Cars WHERE GroupId = ? ORDER BY CreatedAt, Id
            `).bind(auth.groupId).all();
            return { cars: cars.results, memberId: auth.memberId, groupId: auth.groupId };
        }

        // The group's members, so JARVIS can name who refuelled. Read scope only; same group as the key.
        if (params.get("view") === "members") {
            const members = await db.prepare(`
                SELECT Id AS id, Name AS name FROM Members WHERE GroupId = ? ORDER BY Name, Id
            `).bind(auth.groupId).all();
            return { members: members.results.map(member => ({ ...member, isMe: member.id === auth.memberId })),
                memberId: auth.memberId };
        }

        const view = params.get("view");
        const car = params.get("carId");
        const from = params.get("from");
        const until = params.get("until");
        // scope=group reads the whole group's entries, as every member already sees them in the app.
        // Without it, only the key owner's own entries are read, exactly as before.
        const scope = params.get("scope") ?? "me";
        const memberFilter = params.get("memberId");
        const groupBy = params.get("groupBy");
        const limitText = params.get("limit");
        const limit = limitText === null ? 5 : Number(limitText);
        if (!["summary", "latest", "history"].includes(view) || (car && car.length > 100) ||
            (from && !isDate(from)) || (until && !isDate(until)) ||
            (from && until && from >= until) || !["me", "group"].includes(scope) ||
            (memberFilter !== null && (scope !== "group" || memberFilter.length > 100)) ||
            (groupBy !== null && (groupBy !== "member" || scope !== "group" || view !== "summary")) ||
            !Number.isInteger(limit) || limit < 1 || limit > 50) throw new FuelError(400, "invalid_filter");

        const values = [auth.groupId];
        let filter = "e.GroupId = ?";
        if (scope === "me") {
            filter += " AND e.MemberId = ?";
            values.push(auth.memberId);
        } else if (memberFilter) {
            filter += " AND e.MemberId = ?";
            values.push(memberFilter);
        }
        if (car) {
            filter += " AND e.CarId = ?";
            values.push(car);
        }
        if (from) {
            filter += " AND substr(e.Date, 1, 10) >= ?";
            values.push(from);
        }
        if (until) {
            filter += " AND substr(e.Date, 1, 10) < ?";
            values.push(until);
        }
        if (view === "summary" && groupBy === "member") {
            const rows = await db.prepare(`
                SELECT m.Id AS memberId, m.Name AS memberName, COUNT(*) AS count,
                       COALESCE(SUM(e.TotalCost), 0) AS totalCost, COALESCE(SUM(e.Liters), 0) AS liters
                FROM FuelEntries AS e JOIN Members AS m ON m.Id = e.MemberId AND m.GroupId = e.GroupId
                WHERE ` + filter + ` GROUP BY m.Id, m.Name ORDER BY totalCost DESC, m.Name`).bind(...values).all();
            return { members: rows.results.map(row => ({ ...row, isMe: row.memberId === auth.memberId,
                averagePrice: row.liters > 0 ? row.totalCost / row.liters : null })) };
        }
        if (view === "summary") {
            const summary = await db.prepare(`
                SELECT COUNT(*) AS count, COALESCE(SUM(e.TotalCost), 0) AS totalCost,
                       COALESCE(SUM(e.Liters), 0) AS liters
                FROM FuelEntries AS e WHERE `+ filter).bind(...values).first();
            return { summary: { ...summary,
                averagePrice: summary.liters > 0 ? summary.totalCost / summary.liters : null } };
        }
        // Group reads also say who registered each entry (the member the app shows).
        const who = scope === "group" ? ", m.Name AS memberName, (e.MemberId = ?) AS isMe" : "";
        const joinMember = scope === "group"
            ? " LEFT JOIN Members AS m ON m.Id = e.MemberId AND m.GroupId = e.GroupId" : "";
        const entries = await db.prepare(`
            SELECT COALESCE(e.CarName, c.Name) AS carName, e.Date AS date,
                   e.TotalCost AS totalCost, e.Liters AS liters` + who + `
            FROM FuelEntries AS e LEFT JOIN Cars AS c ON c.Id = e.CarId AND c.GroupId = e.GroupId` + joinMember + `
            WHERE `+ filter + ` ORDER BY substr(e.Date, 1, 10) DESC, e.CreatedAt DESC, e.Id DESC
            LIMIT ?`).bind(...(scope === "group" ? [auth.memberId] : []), ...values,
            view === "latest" ? 1 : limit).all();
        return { entries: entries.results.map(entry => scope === "group" ? { ...entry, isMe: Boolean(entry.isMe) } : entry) };
    });
}

export function onRequestPost(context) {
    return run(context, "write", async (db, auth) => {
        const operation = operationId(context.request);
        const body = await context.request.json().catch(() => null);
        if (!body || Array.isArray(body) || typeof body !== "object") throw new FuelError(400, "invalid_body");
        return receipt(await saveFuelEntry(db, auth, body, operation));
    });
}

