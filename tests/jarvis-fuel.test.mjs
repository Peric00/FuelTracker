import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import * as jarvis from "../functions/api/jarvis-fuel.js";
import * as web from "../functions/api/fuel-entries.js";
import * as cars from "../functions/api/cars.js";

const hash = token => createHash("sha256").update(token).digest("hex");
const read = "fixture-read";
const write = "fixture-write";
const member = "fixture-member";
const entry = { carId: "car", date: "2026-11-29", liters: 40, totalCost: 720 };

function fixture(t) {
    const db = new DatabaseSync(":memory:");
    t.after(() => db.close());
    db.exec(`
        CREATE TABLE Groups (Id TEXT PRIMARY KEY, Name TEXT, JoinCode TEXT);
        CREATE TABLE Members (Id TEXT PRIMARY KEY, GroupId TEXT, Name TEXT, TokenHash TEXT);
        CREATE TABLE Cars (Id TEXT PRIMARY KEY, GroupId TEXT, Name TEXT, RegistrationNumber TEXT,
            FuelType TEXT, CreatedAt TEXT);
        CREATE TABLE FuelEntries (Id TEXT PRIMARY KEY, GroupId TEXT, CarId TEXT, CarName TEXT,
            MemberId TEXT, Liters REAL, TotalCost REAL, Date TEXT, CreatedAt TEXT);
        INSERT INTO Groups VALUES ('group', 'Test', 'test'), ('other', 'Other', 'other');
        INSERT INTO Cars VALUES ('car', 'group', 'Volvo', 'ABC123', '', '2026-01-01'),
            ('car2', 'group', 'Saab', 'XYZ999', '', '2026-01-01'),
            ('foreign', 'other', 'Annan bil', '', '', '2026-01-01');
        INSERT INTO Members VALUES ('second', 'group', 'Second', 'x'),
            ('foreign', 'other', 'Foreign', 'y');
    `);
    db.prepare("INSERT INTO Members VALUES ('me', 'group', 'Test member', ?)").run(hash(member));
    const migration = readFileSync(new URL("../migrations/0001_jarvis_fuel.sql", import.meta.url), "utf8");
    db.exec(migration);
    db.exec(migration);
    const credentials = db.prepare("INSERT INTO JarvisFuelCredentials VALUES (?, 'me', 'group', ?, ?, NULL)");
    // Production keys never expire and are only stopped through RevokedAt.
    credentials.run(hash(read), "read", "9999-12-31T23:59:59.999Z");
    credentials.run(hash(write), "write", "9999-12-31T23:59:59.999Z");
    credentials.run(hash("expired"), "read", "2000-01-01T00:00:00.000Z");

    const binding = {
        prepare(sql) {
            const statement = db.prepare(sql);
            return { bind: (...values) => ({
                first: async () => statement.get(...values),
                all: async () => ({ results: statement.all(...values) }),
                run: () => ({ meta: { changes: statement.run(...values).changes } }),
            }) };
        },
        async batch(statements) {
            db.exec("BEGIN");
            try {
                const results = statements.map(statement => statement.run());
                db.exec("COMMIT");
                return results;
            } catch (error) {
                db.exec("ROLLBACK");
                throw error;
            }
        },
    };

    async function call(handler, { token, body, query = "", key, groupId = "group",
        method = body ? "POST" : "GET" } = {}) {
        const headers = new Headers();
        if (token) headers.set("Authorization", `Bearer ${token}`);
        if (key) {
            headers.set("Idempotency-Key", key);
            headers.set("X-FuelTracker-Member", "me");
            headers.set("X-FuelTracker-Group", groupId);
        }
        const request = new Request(`https://fixture.example/api${query}`, {
            method, headers, body: body ? JSON.stringify(body) : undefined,
        });
        const response = await handler({ request, env: { DB: binding } });
        return { status: response.status, ...await response.json() };
    }
    return { db, call };
}

test("scoped credentials, revocation, expiry and group isolation", async t => {
    const { db, call } = fixture(t);
    for (const token of [undefined, member, write, "expired"]) {
        assert.equal((await call(jarvis.onRequestGet, { token, query: "?view=cars" })).status, 401);
    }
    const list = await call(jarvis.onRequestGet, { token: read, query: "?view=cars" });
    assert.deepEqual(list.cars.map(car => car.id), ["car", "car2"]);
    assert.equal((await call(jarvis.onRequestPost, { token: read, key: randomUUID(), body: entry })).status, 401);
    assert.equal((await call(jarvis.onRequestPost, { token: write, key: randomUUID(), body: entry,
        groupId: "other" })).status, 403);
    assert.equal((await call(web.onRequestDelete, { token: write, query: "?id=x", method: "DELETE" })).status, 401);
    assert.equal((await call(cars.onRequestDelete, { token: read, query: "?id=car", method: "DELETE" })).status, 401);
    assert.equal((await call(jarvis.onRequestPost, {
        token: write, key: randomUUID(), body: { ...entry, carId: "foreign" },
    })).status, 404);
    db.prepare("UPDATE JarvisFuelCredentials SET RevokedAt = 'now' WHERE TokenHash = ?").run(hash(read));
    assert.equal((await call(jarvis.onRequestGet, { token: read, query: "?view=cars" })).status, 401);
});

test("duplicate and concurrent delivery, receipt recovery, conflict and deletion", async t => {
    const { db, call } = fixture(t);
    const key = randomUUID();
    const save = (body, id = key) => call(jarvis.onRequestPost, { token: write, key: id, body });
    const receipt = () => call(jarvis.onRequestGet, { token: write, key, query: "?view=receipt" });
    assert.equal((await receipt()).status, 404);
    assert.equal(db.prepare("SELECT count(*) AS n FROM FuelEntries").get().n, 0);
    const [first, second] = await Promise.all([save(entry), save(entry)]);
    assert.equal(first.status, 200);
    assert.deepEqual(second.fuelEntry, first.fuelEntry);
    assert.deepEqual((await receipt()).fuelEntry, first.fuelEntry);
    assert.equal((await save({ ...entry, liters: 41 })).status, 409);
    assert.equal(db.prepare("SELECT count(*) AS n FROM FuelEntries").get().n, 1);
    const another = await save(entry, randomUUID());
    assert.notEqual(first.fuelEntry.id, another.fuelEntry.id);
    const visible = await call(web.onRequestGet, { token: member });
    assert.equal(visible.fuelEntries.length, 2);
    assert.equal(visible.fuelEntries[0].MemberId, "me");
    assert.equal(visible.fuelEntries[0].CarName, "Volvo");
    await call(web.onRequestDelete, { token: member, method: "DELETE", query: "?id=" + first.fuelEntry.id });
    assert.equal((await save(entry)).status, 410);
    assert.equal(db.prepare("SELECT count(*) AS n FROM FuelEntries").get().n, 1);
});

test("registration validates input and preserves legacy web saves", async t => {
    const { call } = fixture(t);
    assert.equal((await call(jarvis.onRequestPost, { token: write, body: entry, key: "invalid" })).status, 400);
    for (const change of [{ liters: -1 }, { totalCost: true }, { date: "2026-02-29" }, { date: "" }]) {
        assert.equal((await call(jarvis.onRequestPost, {
            token: write, key: randomUUID(), body: { ...entry, ...change },
        })).status, 400);
    }
    const previous = await call(web.onRequestPost, {
        token: member, body: { ...entry, date: "2026-11-01T00:00:00", liters: 10, totalCost: 100 },
    });
    assert.equal(previous.fuelEntry.date, "2026-11-01T00:00:00");
    assert.equal(previous.fuelEntry.memberName, "Test member");
});

test("history and weighted statistics filter member, car and date", async t => {
    const { db, call } = fixture(t);
    const add = (memberId, car, date, liters, cost) => {
        db.prepare("INSERT INTO FuelEntries VALUES (?, 'group', ?, 'Test car', ?, ?, ?, ?, 'now')")
            .run(randomUUID(), car, memberId, liters, cost, date);
    };
    add("me", "car", "2026-11-01T00:00:00", 10, 100);
    add("me", "car", "2026-11-20", 30, 600);
    add("me", "car2", "2026-11-25", 50, 1000);
    add("me", "car", "2026-12-01", 15, 100);
    add("second", "car", "2026-11-26", 20, 700);
    const get = query => call(jarvis.onRequestGet, { token: read, query });
    const summary = await get("?view=summary&carId=car&from=2026-11-01&until=2026-12-01");
    assert.deepEqual(summary.summary, { count: 2, totalCost: 700, liters: 40, averagePrice: 17.5 });
    assert.equal((await get("?view=latest&until=2026-12-01")).entries[0].date, "2026-11-25");
    assert.equal((await get("?view=history")).entries.length, 4);
    assert.deepEqual((await get("?view=summary&carId=foreign")).summary,
        { count: 0, totalCost: 0, liters: 0, averagePrice: null });
    assert.equal((await get("?view=summary&from=2026-02-30")).status, 400);
});

test("group reads name who refuelled, summarize per member and stay inside the key's group", async t => {
    const { db, call } = fixture(t);
    const add = (memberId, car, date, liters, cost, group = "group") => {
        db.prepare("INSERT INTO FuelEntries VALUES (?, ?, ?, 'Test car', ?, ?, ?, ?, 'now')")
            .run(randomUUID(), group, car, memberId, liters, cost, date);
    };
    add("me", "car", "2026-11-20", 30, 600);
    add("second", "car", "2026-11-26", 20, 700);
    add("second", "car2", "2026-11-27", 10, 200);
    add("foreign", "foreign", "2026-11-28", 99, 9999, "other");
    const get = query => call(jarvis.onRequestGet, { token: read, query });

    const members = await get("?view=members");
    assert.deepEqual(members.members.map(m => [m.id, m.name, m.isMe]),
        [["second", "Second", false], ["me", "Test member", true]]);

    // Default stays the key owner's own entries.
    assert.equal((await get("?view=history")).entries.length, 1);
    assert.equal((await get("?view=history")).entries[0].memberName, undefined);

    const latest = await get("?view=latest&scope=group");
    assert.equal(latest.entries[0].memberName, "Second");
    assert.equal(latest.entries[0].isMe, false);
    assert.equal((await get("?view=history&scope=group&limit=50")).entries.length, 3);
    assert.equal((await get("?view=history&scope=group&memberId=second")).entries.length, 2);
    assert.deepEqual((await get("?view=summary&scope=group")).summary,
        { count: 3, totalCost: 1500, liters: 60, averagePrice: 25 });

    const perMember = await get("?view=summary&scope=group&groupBy=member&carId=car");
    assert.deepEqual(perMember.members.map(m => [m.memberName, m.count, m.totalCost, m.liters, m.isMe]),
        [["Second", 1, 700, 20, false], ["Test member", 1, 600, 30, true]]);

    // Another group's members and entries are never visible, even when asked for by id.
    assert.equal((await get("?view=history&scope=group&memberId=foreign")).entries.length, 0);
    assert.ok(!JSON.stringify(await get("?view=history&scope=group&limit=50")).includes("9999"));

    for (const query of ["?view=history&memberId=second", "?view=history&scope=all",
        "?view=history&scope=group&limit=51", "?view=latest&scope=group&groupBy=member",
        "?view=summary&groupBy=member"]) {
        assert.equal((await get(query)).status, 400, query);
    }
    // The write key cannot read the group.
    assert.equal((await call(jarvis.onRequestGet, { token: write, query: "?view=members" })).status, 401);
    assert.equal(db.prepare("SELECT count(*) AS n FROM FuelEntries").get().n, 4);
});
