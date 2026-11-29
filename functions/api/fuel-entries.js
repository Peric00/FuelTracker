import { FuelError, fuelErrorResponse, saveFuelEntry } from "../_shared/fuel.js";
import { authenticateMember } from "../_shared/auth.js";


export async function onRequestGet(context) {
    try {
        const auth = await authenticateMember(
            context.request,
            context.env.DB
        );

        if (!auth) {
            return Response.json(
                {
                    success: false,
                    error: "Ogiltig eller saknad token."
                },
                { status: 401 }
            );
        }

        const result = await context.env.DB
            .prepare(`
                SELECT
                    FuelEntries.Id,
                    FuelEntries.GroupId,
                    FuelEntries.CarId,
                    FuelEntries.MemberId,
                    FuelEntries.Liters,
                    FuelEntries.TotalCost,
                    FuelEntries.Date,
                    FuelEntries.CreatedAt,
                    COALESCE(FuelEntries.CarName, Cars.Name) AS CarName,
                    Members.Name AS MemberName
                FROM FuelEntries
                LEFT JOIN Cars
    ON Cars.Id = FuelEntries.CarId
                INNER JOIN Members
                    ON Members.Id = FuelEntries.MemberId
                WHERE FuelEntries.GroupId = ?
                ORDER BY FuelEntries.Date DESC,
                         FuelEntries.CreatedAt DESC
            `)
            .bind(auth.groupId)
            .all();

        return Response.json({
            success: true,
            fuelEntries: result.results
        });
    }
    catch (error) {
        return Response.json(
            {
                success: false,
                error: error.message
            },
            { status: 500 }
        );
    }
}


export async function onRequestPost(context) {
    try {
        const auth = await authenticateMember(
            context.request,
            context.env.DB
        );

        if (!auth) {
            return Response.json(
                {
                    success: false,
                    error: "Ogiltig eller saknad token."
                },
                { status: 401 }
            );
        }

        const entry = await saveFuelEntry(context.env.DB, auth, await context.request.json());
        return Response.json({ success: true, fuelEntry: entry });
    }
    catch (error) {
        if (error instanceof FuelError) return fuelErrorResponse(error);
        return Response.json(
            {
                success: false,
                error: error.message
            },
            { status: 500 }
        );
    }
}


export async function onRequestDelete(context) {
    try {
        const auth = await authenticateMember(
            context.request,
            context.env.DB
        );

        if (!auth) {
            return Response.json(
                {
                    success: false,
                    error: "Ogiltig eller saknad token."
                },
                { status: 401 }
            );
        }

        const url =
            new URL(context.request.url);

        const fuelEntryId =
            url.searchParams.get("id");

        if (!fuelEntryId) {
            return Response.json(
                {
                    success: false,
                    error: "Tankningens id saknas."
                },
                { status: 400 }
            );
        }

        const entry =
            await context.env.DB
                .prepare(`
                    SELECT Id
                    FROM FuelEntries
                    WHERE Id = ?
                      AND GroupId = ?
                    LIMIT 1
                `)
                .bind(
                    fuelEntryId,
                    auth.groupId
                )
                .first();

        if (!entry) {
            return Response.json(
                {
                    success: false,
                    error: "Tankningen kunde inte hittas."
                },
                { status: 404 }
            );
        }

        await context.env.DB
            .prepare(`
                DELETE FROM FuelEntries
                WHERE Id = ?
                  AND GroupId = ?
            `)
            .bind(
                fuelEntryId,
                auth.groupId
            )
            .run();

        return Response.json({
            success: true
        });
    }
    catch (error) {
        return Response.json(
            {
                success: false,
                error: error.message
            },
            { status: 500 }
        );
    }
}