# Svenskt rösttest i isolerad Cloudflare-miljö

Valfritt verktyg. Projektet har valt att inte använda en separat testmiljö, se [publicering och acceptans](jarvis-release.md).

Testpaketet ligger i ignorerade `obj/jarvis-voice-test` med en separat kopia av Pages Functions och ett lokalt Blazor-bygge. Paketet väljer ett slumpmässigt namn för ett nytt Pages-projekt och dess nya D1. SQL-filen lägger in två syntetiska bilar, två tankningar och en separat testmedlem. Testnycklarna skyddas med DPAPI för Windows-användaren som kör JARVIS och upphör efter sju dagar.

## Skapa testnycklar och D1

Kör under din vanliga Windows-användare. `Bundle` återanvänder det förberedda paketet. Kör `dotnet restore` före `Bundle` vid en ny arbetskopia där NuGet-beroendena saknas.

```powershell
Set-Location 'C:\Users\emilp\source\repos\FuelTracker'
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\Prepare-JarvisVoiceTest.ps1 -Step Bundle
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\Prepare-JarvisVoiceTest.ps1 -Step Keys
npx.cmd --yes wrangler@4.169.0 whoami
```

Kontrollera kontot. Om inloggning saknas, kör `npx.cmd --yes wrangler@4.169.0 login` och därefter `whoami` igen. Skapa sedan den isolerade databasen.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\Cloud-JarvisVoiceTest.ps1 -Step D1
```

Skriptet avbryter om namnet redan finns, kontrollerar UUID:t för den nyskapade databasen och kör seed mot testpaketets enda bindning. Seed skapar grundschemat för ett tomt D1 och kör samma additiva integrationsmigration som i FuelTracker. Om initieringen avbryts efter att test-D1 skapats, kontrollera testets namn och UUID i Wrangler innan du fortsätter.

## Publicera testprojektet efter separat godkännande

```powershell
Set-Location 'C:\Users\emilp\source\repos\FuelTracker'
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\Cloud-JarvisVoiceTest.ps1 -Step Publish -Approved
```

Skriptet verifierar den isolerade D1-bindningen och publicerar det fristående Pages-projektet på grenen `voice-test`. Jämför Pages-adressen i Wranglers utdata med testpaketets `Origin`.

## Starta JARVIS mot testprojektet

Använd din befintliga Gemini-nyckel och JARVIS röstmiljö. Om Live-SDK:t saknas i röstmiljön installerar du det enligt JARVIS-dokumentationen.

```powershell
Set-Location 'C:\Users\emilp\source\repos\JARVIS'
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\Start-FuelTrackerVoiceTest.ps1
```

Startaren verifierar de två syntetiska bilarna via testets HTTPS-origin. Den använder en separat DPAPI-katalog och journal i testpaketet. Efter kontrollen bygger den JARVIS lokalt, stoppar en tidigare JARVIS-hanterad start och öppnar `http://127.0.0.1:55175`. Välj Gemini Live och godkänn mikrofonen.

Läs testets Pages-origin och gruppkod med följande kommandon.

```powershell
$kit = 'C:\Users\emilp\source\repos\FuelTracker\obj\jarvis-voice-test'
$test = Get-Content -LiteralPath (Join-Path $kit 'test.json') -Raw | ConvertFrom-Json
$test.Origin
Get-Content -LiteralPath (Join-Path $kit 'join-code.txt')
```

## Kontrollfraser

Under samma kalendermånad som seed skapades är startvärdena 1 220 kr, cirka 18,77 kr/l, Testsaaben som senaste tankning och 720 kr för Testvolvon.

1. Fråga efter de fyra startvärdena.
2. Säg ”Jag har tankat”. Svara ”Testvolvon”. Säg ”35 liter, nej 37 liter, för 690 kronor”. Kontrollera att kvittot anger 37 liter.
3. Säg ”Jag tankade Testsaaben, 21,5 liter för 410 kronor”. Kontrollera att den kompletta utsagan kan sparas i en tur.
4. Upprepa samma registrering direkt. JARVIS ska fråga om det gäller ytterligare en tankning. Avbryt och kontrollera att posten bara visas en gång.
5. Öppna testoriginens **Grupp**, välj att gå med i en befintlig grupp och använd koden från `Get-Content -LiteralPath (Join-Path $kit 'join-code.txt')`. Använd ett fiktivt visningsnamn. På **Historik** ska de två nya tankningarna visas bland de syntetiska posterna.
6. Kör `.\scripts\Stop-Jarvis.ps1` och stäng testets PowerShell. Ordinarie DPAPI-filer och journal ligger kvar på tidigare platser.
