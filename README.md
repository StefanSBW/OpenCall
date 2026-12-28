# OpenCall

Minimalistisk program til video, lyd og skærmdeling direkte mellem 2-4 personer på Windows.

## Hent programmet

Hent den nyeste `OpenCall-Setup-….exe` under **Releases** her på siden, og kør den. Programmet er ikke signeret, så Windows advarer sandsynligvis første gang. Vælg "Flere oplysninger" og "Kør alligevel".

Fra version 0.2.0 henter programmet selv nye versioner. De installeres, når programmet lukkes, eller med det samme fra forsiden.

## Sådan hænger det sammen

- **At finde hinanden:** Alle med den samme rumkode mødes gennem gratis, offentlige Nostr-servere (biblioteket Trystero). Beskederne er krypteret med rumkoden, så serverne ikke kan læse navne, adresser eller koden.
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

1. Hæv `version` i `package.json`, og læg ændringen på `main`.
2. Hent `OpenCall-Windows` fra den færdige kørsel under **Actions**, og pak den ud.
3. Opret en udgivelse under **Releases** med mærket `v` og versionsnummeret, for eksempel `v0.2.0`. Læg **alle tre filer** i, og udgiv den som "Latest".

Uden `latest.yml` finder de installerede programmer ikke den nye version.

## Udvikling

Kræver Node.js 22 eller nyere.

    npm install
    npm start              # start programmet
    npm test               # små, hurtige tests
    npm run test:e2e       # tre rigtige programmer i et opkald (Linux: brug xvfb-run)
    npm run test:screen    # deler en rigtig skærm
    npm run test:quality   # måler opløsning, bitrate og stereolyd (kræver Chrome)
    npm run dist           # bygger installationsfilen i release/

## Filer

- `src/main/` er Electron-delen: vindue, tilladelser og valg af skærm.
- `src/renderer/session.js` er opkaldet: hvem er med, og hvad er deres status.
- `src/renderer/link.js` er den direkte forbindelse til én person.
- `src/renderer/app.js` og `tile.js` er brugerfladen.

Synkroniseret afspilning kan bygges på `session.send(type, data)` og hændelsen `message`, som allerede går direkte mellem deltagerne.
