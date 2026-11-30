# Publicering och acceptans för JARVIS

Ingen separat testmiljö används. Integrationen publiceras direkt i produktion och accepteras med läsning först. Registrering testas senare med en verklig tankning. Påhittade tankningar skrivs inte i produktion.

## Verifierad driftkonfiguration

- Pages-projektet `fueltracker` är kopplat till GitHub och publicerar grenen `master` till `https://fueltracker-bj7.pages.dev`. En push till `master` startar publiceringen.
- Pipelinen kör `build.sh` och publicerar `output/wwwroot`. Funktionerna i `functions/` följer med bygget.
- Produktionsmiljön binder `DB` till D1-databasen `fueltracker-db`. Förhandsmiljön saknar D1-bindning.
- Migrationen `migrations/0001_jarvis_fuel.sql` har körts och de två tabellerna finns. Den körs inte igen.

## Lokalt före publicering

1. Kör `node --test tests/jarvis-fuel.test.mjs` med Node 24, `dotnet build FuelTracker.csproj` och `git diff --check`.
2. Kontrollera att lokal `master` innehåller den senaste `origin/master` så att ingen publicerad ändring försvinner.

## Produktion efter separat godkännande

1. Anteckna aktuell produktionsversion i Pages som återställningspunkt.
2. Pusha granskad `master`. Kontrollera att bygget lyckas, att den vanliga webbappen laddar och att `/api/jarvis-fuel` ger 401 utan nyckel.
3. Skapa två separata 256-bitars slumpnycklar, base64url utan utfyllnad. Spara dem bara DPAPI-skyddade hos JARVIS. Registrera endast respektive SHA-256-hash i `JarvisFuelCredentials` med befintliga `MemberId` och `GroupId`, `Scope` lika med `read` respektive `write`, samt `ExpiresAt` lika med `9999-12-31T23:59:59.999Z`. Produktionsnycklarna saknar alltså utgångsdatum och stoppas genom `RevokedAt`. Båda raderna ska peka på samma medlemskap. `scripts/New-JarvisProductionKeys.ps1` gör detta med stegen `Lookup`, `Create -Approved` och `Revoke -Approved`. Lägg aldrig nycklar, medlems-ID:n eller driftspecifik SQL i repot.
4. Konfigurera JARVIS med `https://fueltracker-bj7.pages.dev` och de två nycklarna.
5. Rösttesta först statistik och historik: månadskostnad, senaste tankning, genomsnittligt literpris och senaste tankningar per bil. Jämför med historiksidan.
6. Registrering testas senare med en verklig tankning efter separat godkännande. Kontrollera kvitto, rättelse före sparning, att posten syns i historiken och att en upprepning inte ger en extra post.

Vid problem, återkalla integrationsnycklarna genom att sätta `RevokedAt` eller ta bort FuelTracker-originen från JARVIS. Vid behov återställ Pages-versionen. Låt de additiva D1-tabellerna ligga kvar så att sparade tankningar och deras operations-ID:n bevaras.
