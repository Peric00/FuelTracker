# Projektstatus för FuelTracker

## Arkitektur

- Blazor WebAssembly använder lokal webbläsarlagring utan grupp och Cloudflare Pages Functions med D1 för gruppdata.
- JARVIS använder `/api/jarvis-fuel` med separata återkallningsbara läs- och skrivnycklar kopplade till samma befintliga gruppmedlem. Statistik omfattar medlemmens egna tankningar och använder samma viktade literpris som historiksidan.
- Webbappens och integrationens registrering går genom samma sparlogik. JARVIS-poster visas via det vanliga historik-API:t. D1 lagrar operations-ID och tankning atomiskt så att omsändningar kan få befintligt kvitto.
- Migrationen `migrations/0001_jarvis_fuel.sql` lägger till två tabeller i befintlig D1. Den innehåller enbart schemat.

## Lokal verifiering

- Fyra API-scenarier körs med Node och syntetisk SQLite bakom ett D1-testgränssnitt. De täcker behörighet, isolering, utgångna och återkallade nycklar, validering, samtidiga anrop, kvitton, radering, legacy-kontrakt och statistik.
- Ett kompletterande lokalt prov med Miniflare och en tillfällig D1-bindning verifierade migration, samtidiga anrop, kvitto, konflikt, vanlig historikläsning och viktat literpris.
- Ett webbläsarprov visade den syntetiska tankningen från samma D1-bindning på den byggda Blazor-appens ordinarie historiksida.
- Blazor-projektet byggde med noll fel och sex befintliga BL0005-varningar i gruppsidan.

## Produktionskontroll 2026-11-30

- Kontrollen gjordes enbart med läsning. Pages-projektet `fueltracker` är Git-kopplat och publicerar `master` till `https://fueltracker-bj7.pages.dev` från `output/wwwroot`. Produktionsmiljön binder `DB` till `fueltracker-db`.
- Produktions-D1 innehåller grundtabellerna och de två integrationstabellerna med förväntat schema. Inga integrationsnycklar eller operationer finns ännu. Befintliga grupper, medlemmar, bilar och tankningar är orörda.
- Den publicerade commiten `9f9729f` (delad datacache) saknades i den lokala grenen. Integrationscommiten lades ovanpå den utan konflikter och testerna kördes igen.

## Drift 2026-11-30

- `cd6ce2d` publicerades via Pages från `master`. Föregående produktionsversion är återställningspunkt. Start, historik, bilar och grupp laddades utan konsolfel och de befintliga API:erna kräver fortfarande inloggning. `/api/jarvis-fuel` ger 401 utan giltig nyckel.
- Produktionsnycklar utan utgångsdatum skapades med `scripts/New-JarvisProductionKeys.ps1` för ett enda befintligt medlemskap. Värdet `9999-12-31T23:59:59.999Z` betyder att nyckeln inte går ut, eftersom `ExpiresAt` är obligatorisk. Återkallning sker via `RevokedAt`.
- Ett tekniskt lästest från JARVIS gav samma biluppslag, senaste tankning, månadskostnad, viktat literpris och historik som direkta D1-frågor. Skrivnyckeln nekades läsning och läsnyckeln nekades kvittouppslag. Inga tankningar eller operationer skrevs.

## Gruppläsning för JARVIS 2026-12-06

- Godkänt av användaren: JARVIS läsnyckel kan läsa gruppens tankningar med `scope=group`, som gruppens
  medlemmar redan ser i appen. Utan parametern läses bara nyckelägarens egna rader, som tidigare.
- Nya läsvyer i `/api/jarvis-fuel`: `view=members` (namn och vem som är nyckelägaren), `memberName` och
  `isMe` i `latest`/`history` med `scope=group`, filtret `memberId`, `limit` 1–50 för historik och
  `view=summary&scope=group&groupBy=member` för summering per medlem. Samma bil- och datumfilter.
- Gruppen härleds alltid från nyckeln. Skrivnyckeln ger ingen läsning. Inga tabeller eller tankningar
  ändras. Testat med syntetiska data i `tests/jarvis-fuel.test.mjs`.

## Kvarstående

Rösttesta statistik och historik med Gemini Live. Testa registrering med en tillfällig tankning som raderas i appen, efter separat godkännande.

Ett [isolerat svenskt rösttest](docs/jarvis-voice-test.md) finns kvar som valfritt verktyg men används inte. Seed har verifierats lokalt med Wrangler och Cloudflare-kontrollerna har provats med mockade Wrangler-anrop.
