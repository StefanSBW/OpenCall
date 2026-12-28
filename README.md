# OpenCall

Minimalistisk program til video, lyd og skærmdeling direkte mellem 2-4 personer på Windows.

## Hent programmet

Hent den nyeste `OpenCall-Setup-….exe` under **Releases** her på siden, og kør den. Programmet er ikke signeret, så Windows advarer sandsynligvis første gang. Vælg "Flere oplysninger" og "Kør alligevel".

Fra version 0.2.0 henter programmet selv nye versioner. De installeres, når programmet lukkes, eller med det samme fra kontaktlisten. Under Indstillinger og Opdateringer kan man selv søge efter en ny. Efter en opdatering viser programmet, hvad der er nyt.

## Kom i gang

1. Vælg et navn og eventuelt et billede. Der er ingen konto, og profilen findes kun på computeren.
2. Tryk "Tilføj kontakt". Send din kontaktkode til en ven, eller indsæt den kode, du har fået. Den anden skal sige ja.
3. Skriv eller ring fra kontakten. "Nyt opkald" ringer til flere på én gang, og under et opkald kan flere ringes op.

Når vinduet lukkes, kører OpenCall videre ved uret, så andre kan ringe. Det kan slås fra under indstillinger. En rumkode kan stadig bruges til at mødes med nogen, der ikke er kontakter.

## Sådan hænger det sammen

- **Profilen** er en hemmelig nøgle i `%APPDATA%/OpenCall/profile.json`. Windows krypterer den til den bruger, der er logget ind, så en kopi af filen ikke kan bruges på en anden computer. Kontaktkoden er den tilhørende offentlige nøgle. Går computeren tabt, skal man bruge sin sikkerhedskopi eller oprette en ny profil.
- **Beskeder, online-status og opkaldsanmodninger** går krypteret gennem flere gratis Nostr-servere på én gang, ikke direkte. Kun modtageren kan læse dem. Serverne kan se IP-adresser, og hvilken nøgle der modtager noget, men ikke indholdet eller hvem der sendte det.
- **Er modtageren offline,** bliver serverne bedt om at gemme beskeden i 30 dage. Det er de ikke forpligtet til, så afsenderens program sender den igen, indtil modtagerens program har bekræftet den.
- **Samtalerne** ligger krypteret (AES-256) i programmets mappe på hver computer, med en nøgle lavet ud fra profilens hemmelige nøgle. Tidspunkter og kontaktkoder ligger ukrypteret. Det beskytter en stjålet disk eller en kopi af mappen, men ikke mod en, der sidder ved computeren med din Windows-bruger åben.
- **Sikkerhedskopien** (`.ocbackup`) rummer profil, kontakter og samtaler og kan kun åbnes med gendannelsesnøglen. Den opdateres én gang i døgnet, når OpenCall kører. Brug kun profilen på én computer ad gangen.
- **Billeder i chatten** hentes direkte fra afsenderen, når begge er online. De ligger krypteret i programmets mappe og slettes efter 30 dage, hvis man ikke vælger andet.
- **Delte filer** bliver liggende på afsenderens computer. De udvalgte kontakter henter dem direkte derfra, og en afbrudt overførsel fortsætter, hvor den slap. Er filen ændret siden, skal den deles igen. Når alle har hentet filen, stopper delingen af sig selv, og originalen bliver liggende. Under et opkald begrænses hastigheden, så lyd og billede går først.

- **At finde hinanden i et opkald:** Et opkald er et rum med en hemmelig kode, som følger med anmodningen. Alle med koden mødes gennem gratis, offentlige Nostr-servere (biblioteket Trystero). Beskederne er krypteret med rumkoden, så serverne ikke kan læse navne, adresser eller koden.
- **Opkaldet:** Lyd og video går krypteret direkte mellem deltagerne med WebRTC. Alle sender til alle, så upload stiger med antallet af deltagere.
- **Begrænsning:** Nogle netværk blokerer direkte forbindelser. Så skal der en TURN-server til, som tilføjes i `src/renderer/config.js`.
- **Privatliv:** Deltagerne i et rum kan se hinandens IP-adresser. Det følger af at forbinde direkte.

## Kvalitet

| | Opløsning | Billeder/sek. | Maks. bitrate pr. modtager |
|---|---|---|---|
| Kamera | op til 1920×1080 | 30 | 8 Mbit/s |
| Skærm, flydende | skærmens egen | op til 60 | 25 Mbit/s |
| Skærm, skarp | skærmens egen | op til 30 | 15 Mbit/s |
| Stemme | Opus 48 kHz | | 128 kbit/s |
| Computerens lyd | Opus 48 kHz stereo | | 256 kbit/s |

Når forbindelsen ikke kan følge med, falder antallet af billeder i sekundet før opløsningen. Tallene ændres i `src/renderer/config.js`.

Skærmdeling afspilles med 0,4 sekunders buffer, så små udfald bliver jævnet ud. Samtalen er ikke forsinket.

## Udgiv en ny version

1. Hæv `version` i `package.json`, skriv det nye øverst i `src/renderer/news.js`, og læg ændringen på `main`.
2. Åbn **Actions**, vælg **Udgiv ny version** til venstre, og tryk **Run workflow** to gange.

GitHub bygger og tester så programmet og opretter udgivelsen med de tre filer, opdateringen bruger: installationsfilen, dens `.blockmap` og `latest.yml`. Fejler en test, bliver intet udgivet. Installerede programmer henter selv den nye version inden for fire timer.

## Udvikling

Kræver Node.js 22 eller nyere.

    npm install
    npm start              # start programmet
    npm test               # små, hurtige tests
    npm run test:e2e       # tre rigtige programmer, der skriver og ringer (Linux: brug xvfb-run)
    npm run test:files     # billeder, delte filer, kryptering og sikkerhedskopi
    npm run test:settings  # indstillinger, opdateringer og nyheder
    npm run test:screen    # deler en rigtig skærm
    npm run test:quality   # måler opløsning, bitrate og stereolyd (kræver Chrome)
    npm run dist           # bygger installationsfilen i release/

## Filer

- `src/main/` er Electron-delen: vindue, tilladelser og valg af skærm.
- `src/renderer/session.js` er opkaldet: hvem er med, og hvad er deres status.
- `src/renderer/link.js` er den direkte forbindelse til én person.
- `src/renderer/people.js` er kontakter og chat, og `ringer.js` er opkaldsanmodninger. Begge testes uden net i `test/people.test.mjs`.
- `src/renderer/files.js` og `transfer.js` er billeder og delte filer. `vault.js` og `db.js` er krypteringen på computeren og sikkerhedskopien.
- `src/renderer/mailbox.js` og `envelope.js` er forbindelsen til serverne og krypteringen.
- `src/renderer/app.js` binder det hele sammen. `call.js`, `talk.js`, `tile.js` og `settings.js` er brugerfladen.

Synkroniseret afspilning kan bygges på `session.send(type, data)` og hændelsen `message`, som allerede går direkte mellem deltagerne.
