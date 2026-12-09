# Dota Coach

Dota Coach er en coach for Dota 2 som kjører på din egen PC, litt som Blitz for League of Legends:

- **Før kampen – automatisk draft-hjelp:** appen leser draften rett fra spillet når Dota sender den, ellers fra skjermen. Overlayet viser mens du picker:
  - de beste pickene for din posisjon og rank, ut fra fiendene, lagkameratene og bans, f.eks. «Sterk mot Axe +6 %» eller «Gir laget initiering»,
  - hva laget ditt mangler («Laget mangler en frontlinje»),
  - forslag til bans.
  Du kan også legge inn eller rette heroer selv.
- **I kampen – live-coach og overlay:**
  - **Fight-meter** som sier om du bør *kjempe*, *presse*, *farme* eller *trekke deg* akkurat nå, og hvorfor.
  - Neste item, hvor mye gull du mangler, og items mot akkurat dette fiendelaget.
  - **Neste evne å skille**, **talentvalg** med prosent fra pro-kamper, og hvilket **nøytralt item** og hvilken **fortryllelse** du bør velge (sier fra når et nytt tier åpner, og når du bør oppgradere).
  - **«Kjøp nå»** som tilpasser seg kampen: Healing Salve når du ofte har lite HP, Clarity eller Soul Ring når du går tom for mana, Infused Raindrops mot magiske laners, Magic Wand mot spell-spammere, Dust mot usynlige helter, og mer.
  - **Når du dør:** hva som gikk galt (f.eks. «BKB var klar, men ble ikke brukt», «ingen TP»), hva du bør kjøpe mens du er død, og om du bør kjøpe deg tilbake.
  - Varsler som lav HP, ingen TP, items i stashen, ubrukte skill-poeng og at du står dypt på fiendens side.
  - Timere for runer, stacks, neutral items, Tormentor og Roshan.
  - Hvor du bør farme, og tips som leses opp med stemme.
- **Etter kampen – kampanalyse:**
  - Karakter (S–D) og poeng for laning, farm, overlevelse, items, fights og disiplin.
  - Hva som gikk bra, hva som gikk dårlig, og 3–5 konkrete ting å jobbe med til neste kamp.
  - Grafer, kart over hvor du døde (og hvorfor), item-timinger og viktige øyeblikk.
- **Kamphistorikk og trender:** snittscore, vinnerrate og feilene du gjør oftest over de siste kampene.
- **Meta og builds:** tier-liste per posisjon og rank, og populære builds, skill-rekkefølge, talenter og nøytrale items for hver hero.

Alt er laget for patch **7.42**. Meta og builds hentes fra OpenDota, så de oppdateres av seg selv.

---

## Kom i gang (Windows)

1. **Installer Node.js:** last ned «LTS» fra <https://nodejs.org> og installer med standardvalg.
2. **Last ned denne mappen** (`dota-coach`) til PC-en, for eksempel `C:\dota-coach`.
3. **Dobbeltklikk `setup.bat`.** Den finner Dota-mappen og legger inn konfig-filen for Game State Integration.
4. **I Steam:** høyreklikk *Dota 2* → *Egenskaper* → *Generelt* → *Startalternativer*, og skriv inn:
   ```
   -gamestateintegration
   ```
5. **I Dota 2:** *Innstillinger → Video → Visningsmodus: Borderless Window* (da kan overlayet ligge oppå spillet).
6. **Dobbeltklikk `Dota Coach.bat`.** Appen åpner seg med et overlay på høyre side av skjermen. Første gang laster den ned app-komponenten (~100 MB, tar et minutt).
7. **Start Dota 2.** Statusen nede til venstre i appen blir grønn når data kommer inn.

> Vil du se hvordan alt ser ut uten å starte Dota? Dobbeltklikk **`demo.bat`**. Da spilles en simulert kamp med Anti-Mage, og kampanalysen dukker opp til slutt.
>
> Vil du heller bruke nettleseren enn appen? Kjør **`start.bat`** i stedet for `Dota Coach.bat`.

### Hurtigtaster i appen

| Tast | Funksjon |
|---|---|
| <kbd>Alt+Shift+D</kbd> | Vis eller skjul appvinduet |
| <kbd>Alt+Shift+C</kbd> | Vis eller skjul overlayet |
| <kbd>Alt+Shift+M</kbd> | Flytt overlayet (dra det), og trykk igjen for å låse |
| <kbd>Alt+Shift+S</kbd> | Tale av og på |

Lukker du appvinduet, fortsetter coachen i bakgrunnen (ikonet nede til høyre ved klokka). Avslutt helt via høyreklikk på ikonet.

### Andre måter å se coachen på

| Alternativ | Slik gjør du |
|---|---|
| **Lite vindu som alltid ligger øverst** | Kjør `start.bat`, og trykk «⧉ Overlay-vindu» øverst i dashboardet (Chrome/Edge). |
| **Mobil eller nettbrett som skjerm nr. 2** | Kjør `start.bat --lan` og åpne adressen den skriver ut, på samme Wi-Fi. |

### Tale

Tipsene leses opp med Windows-stemmen. For norsk uttale: *Innstillinger → Tid og språk → Tale → Legg til stemmer → Norsk (bokmål)*. Velg stemme og hastighet under *Oppsett*.

---

### Snarvei på skrivebordet

Første gang desktop-appen starter, lager den snarveien **Dota Coach** med eget ikon på skrivebordet. Sletter du den, kommer den ikke tilbake. Flytter du mappen, oppdateres snarveien neste gang appen starter.

## Oppdateringer – du trenger aldri laste ned på nytt

Dota Coach oppdaterer seg selv fra GitHub:

- Når appen starter, ser den etter en ny versjon. Finnes det en, og du ikke er i en kamp, installeres den automatisk, og appen starter på nytt i løpet av noen sekunder.
- Mens appen kjører, sjekker den hver tredje time. Kommer det noe nytt, får du et banner med **Oppdater nå**. Den oppdaterer aldri av seg selv midt i en kamp.
- Bare filene som er endret, lastes ned, og hver fil sjekkes mot GitHub før den tas i bruk.
- Før noe byttes ut, tas det backup (mappen `backup/`). Den nye versjonen testes før den startes. Feiler testen, settes den gamle versjonen tilbake automatisk.
- Under **Oppsett → Oppdateringer** ser du hva som er nytt. Der kan du også se etter oppdateringer selv, slå av automatisk installering, eller **angre siste oppdatering**. Starter ikke appen i det hele tatt, kjør `rollback.bat`.
- Innstillingene dine og kamphistorikken din blir aldri rørt av en oppdatering.

> **Har du egne endringer i filene?** De blir overskrevet når en ny versjon kommer, men en kopi ligger i `backup/`.

### Hjelp coachen å bli bedre

Under **Oppsett** finner du **📋 Kopier diagnose**. Den kopierer versjon, status, eventuelle feilmeldinger og de siste kampanalysene (ingen passord eller personlig info). Lim teksten inn i chatten med Claude sammen med det du vil ha endret. Da kan forbedringen sendes ut som en oppdatering, og du får den automatisk.

## Fight-meteret: når du bør kjempe og når du bør farme

Øverst i live-coachen og i overlayet står det hele tiden én av disse:

| Visning | Betyr |
|---|---|
| ⚔️ **KJEMP** | Du er på et powerspike. Se etter fights eller en gank. |
| 🔥 **PRESS** | Ta initiativ: press tårn, ta objektiver og bli med når laget går. |
| ⚖️ **NØYTRAL** | Farm, men vær klar til å bli med. |
| 🌾 **FARM** | Farm og chill. Vent til du er sterkere. |
| 🛑 **TREKK DEG** | Ikke kjemp nå. |

Det regnes ut fra blant annet:

- **Powerspikes:** et nytt nøkkelitem (Battle Fury, BKB, Blink …) eller nivå 6.
- **Cooldowns:** om ultimaten eller BKB/Blink er klare.
- **Om du er nær neste item:** «Bare 400 gull til BKB. Farm den ferdig først.»
- **Hero-kurve:** early-, mid- eller late-game hero, og hvilket lag som er sterkest i denne fasen (bruker draften).
- HP og mana, kill-ledelse, Aegis, nylige dødsfall og buyback.

Du ser alltid hvorfor, f.eks. «+25 Nytt powerspike: Battle Fury» og «−20 Ultimaten er på cooldown». Når meteret skifter, får du beskjed med tale.

## Dine heroer (hero-griden i Dota)

Appen leser hero-griden din i Dota (*Heroes → Grid*). Kategorier som heter **Carry**, **Mid**, **Offlane**, **Soft support**, **Hard support** (eller **Support**) og **Bans** brukes slik:

- Under *Draft-hjelp* og i overlayet kommer **Beste av dine heroer** først, for rollen du har valgt, med de samme tallene og «Hvorfor?».
- Heroene dine vises øverst og merkes **din** (de kan også stå utenfor de vanlige posisjonene sine), og heroene i **Bans** prioriteres blant ban-forslagene.
- Under *Oppsett* ser du hvilken grid appen fant, og hvor mange heroer den har per rolle.

## Fiendene i draften

Dota sender ikke fiendens picks til andre apper mens du selv spiller (bare tilskuere får draften). Dota Coach får fiendene inn på tre måter:

1. **Skriv dem inn selv – raskest og sikrest.** Under *Draft-hjelp* skriver du navnet eller en forkortelse og trykker Enter: `pa`, `am`, `wr`, `qop`, `sf`, `wk`, `od`, `np`, `cm`, `es` … Fem fiender tar rundt ti sekunder på skjerm nummer to. Velg raden (Fiender, Ditt lag, Bans) ved å klikke på den.
2. **Skjermlesing (desktop-appen).** `Dota Coach.bat` ser på heroportrettene øverst på skjermen under draften. Det den tror den ser, kommer opp med **✓** og **✗** i *Draft-hjelp*, og bare heroer du godtar, brukes i forslagene. Vil du heller at den legger dem inn selv, kryss av for **Legg inn uten å spørre**. Du kan også slå den helt av.
3. **Fra Dota selv i kampen.** Sender Dota fiendeheroer i kartdataene (minimapet), legges de inn automatisk med en gang de er sett, merket **SPILL**. Det er Dotas egne data, så det blir aldri feil hero.

Gjenkjenningen virker best når Dota står i *Borderless Window*. Bommer den, trykk **📸 Lagre skjermbilde** under draften, og send bildet og «Kopier diagnose» til Claude, så blir den justert i neste oppdatering.

## Hvor kommer forslagene fra? (og hvorfor de er der)

Draft-hjelpen virker som [dotapicks.com](https://dotapicks.com/): hver hero rangeres etter **hvor mye vinnersjansen til laget ditt endres** hvis dere picker den, f.eks. **+4,2 %**. Tallet bygger på tre ting fra offentlige rankede kamper i ranken din (to og to ranker slått sammen, f.eks. Legend–Ancient):

| Del | Hva den betyr |
|---|---|
| **Matchups** | For hver fiende: hvor mange prosentpoeng oftere helten vinner mot den enn de to heroenes vanlige vinnerrate tilsier. Står som tall ved fiendens portrett (+3,1 / −2,0). |
| **Synergi** | Det samme for lagkameratene: hvor mye bedre de to gjør det sammen enn forventet. Står etter «med». |
| **Vinnerrate** | Hvor ofte helten vinner i ranken din. |

- Hvert tall ganges med n / (n + 200), der n er antall kamper bak. Tall fra få kamper trekkes mot 0, og snitt under 50 kamper merkes **Få kamper**. Hold musa over et tall for å se vinnerrate og antall kamper.
- Hvor mye de tre delene teller, er tilpasset på ekte kamper og sjekket på nesten én million nyere kamper modellen ikke har sett. Den treffer bedre enn tallene dotapicks oppgir (AUC 0,61 mot 0,59, myntkast er 0,5), men draften avgjør bare en del av kampen.
- **Vinnersjanse** øverst viser hele draften så langt, med karakter (A+ til F) sammenlignet med ekte drafter. Heroer som ikke er valgt ennå regnes som gjennomsnittlige.
- **Hvorfor?** viser hver del i prosentpoeng vinnersjanse, med vinnerrate, forventet vinnerrate og antall kamper for hver fiende og lagkamerat.
- Kjente counters fra kunnskapsbasen («Counter Helix treffer alle illusjonene»), kjente kombos, det laget mangler og «Lett å countre» vises som info, men endrer ikke rekkefølgen.
- **Bans**: heroene som ville økt fiendens vinnersjanse mest, vektet med hvor ofte de blir picket i ranken din.
- **Unngå**: heroer folk spiller i rollen din som taper mot akkurat disse fiendene.
- Bare heroer som spilles i rollen din (de to vanligste posisjonene deres) foreslås, pluss dine egne heroer fra hero-griden.

Under **Meta** ser du vinnerrate, pick-rate og antall kamper for hver hero i ranken din. Klikker du på en hero, ser du hvem den er sterkest og svakest mot, med tall.

Tallene følger med appen (rundt 3,3 millioner rankede kamper fra patch 7.42) og blir oppdatert med appoppdateringene. Dotabuff har ingen åpen tilgang til dataene sine, men de bygger på de samme offentlige kampene.

**Items mot fiendene** (*Mot fiendelaget*, *Kjøp nå* og *Draft-hjelp*) kommer fra den samme kunnskapsbasen. For alle 127 heroene står det hva som virker mot dem og hvorfor, og hver påstand er sjekket mot evne- og item-beskrivelsene i 7.42 (BKB bare mot ting som ikke går gjennom BKB, Linken's bare mot målrettede evner, og så videre). Listen tilpasses deg:

- **Bare items helten og rollen din faktisk kjøper.** En support får ikke MKB, og Zeus får ikke Silver Edge. Kjøper pro-spillere på helten din itemet, står det «Pro-spillere på … kjøper den».
- **Items som svarer på flere fiender kommer først.** Du ser hvilke fiender det gjelder, og grunnen for hver av dem.
- **Det du allerede har, telles med.** Har du Bloodthorn, foreslås ikke MKB for å treffe gjennom evasion.
- **Per fiende** finner du hva de gjør, de beste itemene for deg og hvilke heroer som countrer dem.

*Populær build* og *Neste item* er det pro-spillere på helten din kjøper oftest, og tar ikke hensyn til fiendene. Svarer et counter-item på flere fiender, står det **«Vurder … først»** under *Neste item*.

**Feil forslag?** Trykk 👎 ved det. Det lagres hos deg (`feedback.json`) og kommer med i «Kopier diagnose», så kan det rettes i neste oppdatering.

## Minimap med live-rute

Desktop-appen viser et eget lite kart (som standard rett over minimapet i spillet, nederst til venstre). Det viser hvor du er, og en stiplet rute med nummererte stopp til der du bør gå nå:

- **Laning:** bli i lanen, stack nærmeste leir ved :53 (supports), power-runen før 6:00 (mid), bounty- og wisdom-runer.
- **Midgame og lategame:** en farm-rute på egen side (bølge → egen jungel → neste bølge), objektiver når laget presser, og «Tilbake til fontenen» når HP-en er lav eller fight-meteret sier trekk deg.
- **Mens du er død:** hvor du bør gå etter respawn.

Ruten oppdateres live mens du beveger deg, og hopper ikke fram og tilbake. Kartet er omtrentlig (soner, ikke eksakte leirer), og bølgene er beregnet ut fra klokka. Flytt kartet med <kbd>Alt+Shift+M</kbd>, eller slå det av under *Oppsett*.

## Evner, talenter og nøytrale items

Coachen henter skill-rekkefølgen, talentene og de nøytrale itemene fra de siste ~400 pro-kampene med heroen din (OpenDota), og bruker dem live:

- **Neste evne:** når du har et ubrukt poeng, sier den hva du bør skille, f.eks. «Skill Blink (nivå 3) – 82 % av pro-spillerne gjør det her». Den foreslår aldri noe du ikke kan skille ennå.
- **Talenter:** ved nivå 10, 15, 20 og 25 ser du hvor mange som velger hver side, og hvilket som er anbefalt. Dør du mye, får du et hint om det defensive valget.
- **Nøytrale items:** når du kan lage et nøytralt item, viser den artefaktene med andelen pro-spillere som bruker dem, og anbefaler en fortryllelse ut fra rollen din (carry, mid, offlane eller support). Pro-kampene viser bare nøytralt item i sluttbuilden, så for tidlige tiers velges artefakten ofte etter hva statsene gir helten din.

## Kampanalyse etter kampen

Coachen tar opp kampen underveis (hvert 10. sekund, pluss hendelser). Når kampen er ferdig, åpnes analysen automatisk under **Kamper**:

- **Karakter og poeng** totalt og per område. Supports vurderes etter andre mål enn carries (mer vekt på fights og overlevelse, ikke på farm).
- **Dette gikk bra / Dette kan bli bedre:** f.eks. «72 last hits ved 10:00 (mål 65)» eller «3 av dødsfallene skjedde på fiendens side av kartet».
- **Fokus til neste kamp:** konkrete tips for de svakeste områdene.
- **Hvor du døde:** kart med alle dødsfall og årsak (på fiendens side, mens coachen sa FARM, med mye upålitelig gull, uten TP …).
- **Item-timinger** sammenlignet med en vanlig spiller på samme hero, og **viktige øyeblikk** (powerspikes, Roshan, dødsfall).
- **Fra OpenDota:** hero damage, tårnskade og net worth (rangert på laget ditt), og wards og stacks hvis kampen er analysert. Dette kommer 5–15 min etter kampen, og bare hvis *Expose Public Match Data* er slått på i Dota (Innstillinger → Sosialt).

Rapportene lagres i mappen `matches/` på din PC.

## Fair play

Coachen bruker bare **Valves offisielle Game State Integration** (den samme som brukes av blant annet strømmeverktøy). Den:

- ser bare det du selv ser: din hero, gull, items, klokke og posisjon,
- leser draften fra **skjermbildet** (det du selv ser på skjermen), ikke fra spillet,
- leser **ikke** minnet til spillet og endrer ingenting i Dota,
- viser **ingen** info om motspillerne som profiler, MMR eller historikk (det har Valve forbudt i overlays).

## Feilsøking

| Problem | Løsning |
|---|---|
| Statusen blir aldri grønn | Sjekk at `-gamestateintegration` står i startalternativene, og start Dota på nytt. Kjør `setup.bat` på nytt. Finner den ikke Dota, kjør `setup.bat --path "D:\SteamLibrary\steamapps\common\dota 2 beta"`. |
| «Porten er allerede i bruk» | Coachen kjører allerede (sjekk ikonet ved klokka). |
| Ingen builds eller meta | Coachen trenger internett for å hente fra OpenDota. Etterpå lagres dataene i `cache/`. |
| Overlayet vises ikke over spillet | Dota må stå i *Borderless Window*, ikke vanlig fullskjerm. |
| Draften fylles ikke inn av seg selv | Bruk desktop-appen (`Dota Coach.bat`) og *Borderless Window*. Se at «🤖 Automatisk» står under *Draft-hjelp*. Bommer den, trykk **📸 Lagre skjermbilde** og send bildet til Claude. Heroene kan alltid legges inn for hånd. |
| Ingen råd om evner eller talenter | Rådene kommer fra OpenDota. Uten internett, eller for helt nye heroer, finnes det ikke data ennå. |
| Ingen tale | Trykk <kbd>Alt+Shift+S</kbd>, og velg en stemme under *Oppsett*. |
| Ingen kampanalyse | Analysen lages for kamper som varer minst 5 minutter, og bare når coachen kjørte under kampen. |
| En oppdatering ødela noe | Oppsett → **Angre siste oppdatering**, eller kjør `rollback.bat`. Si fra, så blir det fikset i neste versjon. |
| «Oppdateringen feilet» | Sjekk internett. GitHub begrenser antall sjekker i timen, så prøv igjen senere. |

## Tilpass selv

All spillkunnskap ligger som vanlig tekst:

- `data/knowledge.js`: timinger, «fokus»-tekster, counter-items, tips mot heroer, hero-kurver (early/mid/late) og powerspike-items.
- `data/positions.js`: hvilke posisjoner hver hero spilles i.
- `src/coach/rules.js`: alle live-varslene.
- `src/coach/fight.js`: hvordan fight-meteret regnes ut.
- `src/coach/analysis.js`: karakterene, tersklene og tipsene i kampanalysen.

Kommer det en ny patch, sjekk timingene i `data/knowledge.js`. Hero- og item-lister oppdateres med `npm i --no-save dotaconstants && npm run build-data`.

## For utviklere

```
npm test              # tester (node:test, ingen avhengigheter)
npm run server        # bare serveren
npm run simulate      # simulert kamp mot en kjørende server (--speed 15 --hero juggernaut --start 600)
npm run overlay       # desktop-appen (Electron) – starter serveren selv
node src/selftest.js  # selvtesten som kjøres etter hver oppdatering
node tools/release.js patch "Hva er nytt"   # ny versjon (se CLAUDE.md)
```

Serveren (`src/server.js`) har ingen avhengigheter utover Node. Den tar imot GSI på `POST /gsi`, regner ut coach-tilstanden (`src/coach/`) og sender den til appen og overlayet med Server-Sent Events (`/api/stream`). Kamper analyseres i `src/coach/analysis.js` og lagres i `matches/`. OpenDota-svar lagres i `cache/`, slik at appen holder seg godt under rate-limiten.

Data: [OpenDota API](https://docs.opendota.com) og [dotaconstants](https://github.com/odota/dotaconstants). Dota 2 er et varemerke for Valve Corporation. Dette prosjektet er ikke tilknyttet Valve.
