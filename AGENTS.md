# Utvecklingsregler

- FuelTracker är en Blazor WebAssembly-app med Cloudflare Pages Functions och D1-bindningen `DB` för gruppdata. Webbappens läge utan grupp använder lokal webbläsarlagring.
- Återanvänd de befintliga modellerna, gruppgränserna, bilregistret och affärslogiken. Bevara kompatibiliteten för vanliga webb- och mobilanrop.
- JARVIS använder avgränsade, återkallningsbara läs- och skrivnycklar. Servern härleder grupp och medlem från behörigheten. Lämna aldrig ut nycklar eller privat historik i Git eller diagnostik.
- En omsändning med samma operations-ID ska aldrig lägga till en extra tankning. Spara operations-ID och tankning i samma D1-transaktion och bevara operationsspåret efter radering.
- Testa med syntetiska data. Kör `node --test tests/jarvis-fuel.test.mjs`, `dotnet build FuelTracker.csproj` och `git diff --check` före leverans.
- Produktionsmigration, publicering, push och ändring av verkliga tankningsuppgifter kräver separat uttryckligt godkännande. Dokumentera arkitektur, verifiering och kvarstående arbete i `PROJECT_STATUS.md`.
