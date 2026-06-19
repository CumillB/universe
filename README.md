# Drafting Board — realtidsserver

Det här är en komplett server för realtidssamarbete på er idé-canvas. Flera personer
kan vara inne på samma board samtidigt och se varandras ändringar direkt — nya kort,
flyttade kort, kopplingar, allt synkas live, ungefär som Miro.

**Inga npm-paket krävs.** Servern är skriven med bara Node.js inbyggda funktioner
(http, crypto) plus en egen liten WebSocket-implementation. Det gör den enklare att
hosta — `npm install` behövs inte ens, det räcker med `node server.js`.

## Vad är vad

```
server.js     — huvudservern (HTTP API + WebSocket-realtid)
ws.js         — egen WebSocket-implementation (ingen extern dependency)
db.js         — databaslager (SQLite om tillgängligt, annars JSON-fil)
public/
  index.html  — själva appen (canvas, kort, AI-chatt, allt)
```

## Köra lokalt (för att testa innan ni hostar)

```bash
node server.js
```

Servern startar på port 3000. Öppna `http://localhost:3000` i webbläsaren, ange en
6-siffrig kod (t.ex. 123456) — den skapas automatiskt om den inte finns. Öppna samma
adress i en annan flik/enhet och ange samma kod för att testa samarbetet.

Vill ni köra på en annan port:
```bash
PORT=8080 node server.js
```

## Hosta den så andra kan ansluta

Servern måste vara igång på en adress som är nåbar över internet — inte bara på er
egen dator. Här är de enklaste sätten, alla har gratisnivåer som räcker gott för det
här:

### Alternativ 1: Render.com (enklast, rekommenderas)

1. Skapa konto på render.com
2. Lägg upp denna mapp i ett GitHub-repo (eller ladda upp direkt om Render stödjer det)
3. "New Web Service" → koppla repot
4. Build command: lämna tomt (inget att bygga)
5. Start command: `node server.js`
6. Render ger er en URL typ `https://ert-namn.onrender.com` — det är er serveradress

### Alternativ 2: Railway.app

1. Skapa konto på railway.app
2. "New Project" → "Deploy from GitHub repo"
3. Railway upptäcker automatiskt att det är ett Node-projekt och köra `node server.js`
4. Ni får en URL under Settings → Networking → "Generate Domain"

### Alternativ 3: Fly.io

Kräver deras CLI men ger mer kontroll. Följ deras "Deploy a Node app"-guide, peka på
denna mapp.

### Alternativ 4: Egen VPS (DigitalOcean, Hetzner, etc.)

```bash
# på servern
git clone <ert-repo>
cd realtime-server
node server.js
```

Använd gärna `pm2` eller liknande för att hålla processen igång efter omstart:
```bash
npm install -g pm2
pm2 start server.js --name drafting-board
pm2 save
```

## Viktigt efter deployment

När servern är uppe på sin riktiga adress (t.ex. `https://ert-namn.onrender.com`):

- Öppna den adressen i webbläsaren — appen (index.html) serveras automatiskt från
  samma server, så ni behöver inget separat ställe att hosta klientfilen.
- Appen antar att servern finns på samma adress som sidan är laddad från. Det
  fungerar automatiskt så länge ni öppnar appen via serverns egen URL.
- Om ni av någon anledning hostar `index.html` separat från servern, gå in i
  Inställningar (kugghjulet) i appen och fyll i "Server address" manuellt.

## Hur board-koder fungerar

Det finns ingen inloggning. Vem som anger samma 6-siffriga kod hamnar på samma
delade board och ser allt som finns där, live. Koden fungerar alltså som ett
"rum" — dela den med de som ska vara med, som ett mötesrum-nummer.

Boards och allt innehåll sparas permanent i databasen (`data/boards.sqlite` eller
`data/boards.json` beroende på vad er Node-version stödjer), så de finns kvar även
om servern startas om.

## Begränsningar att känna till

- **Ingen åtkomstkontroll utöver koden själv.** Vem som har koden kan se och
  redigera boardet. Bra för ett team som delar koden internt, inte lämpligt för
  känslig information utan ytterligare skydd.
- **Filuppladdningar** i kort skickas som base64 över WebSocket (max 4MB per fil,
  samma gräns som tidigare). Stora filer kan kännas långsamma med många samtidiga
  användare.
- **AI-chatten** kräver fortfarande att varje person anger sin egen Anthropic
  API-nyckel i Inställningar — den delas inte mellan användare.
- **node:sqlite är experimentell** i Node.js. Om er hosting-tjänsts Node-version
  inte stödjer den faller servern automatiskt tillbaka till en enkel JSON-fil för
  lagring (fungerar precis likadant, bara något mindre effektivt vid väldigt stora
  boards).
