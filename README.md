# OpenCall

Minimalistisk program til opkald, skærmdeling, chat og film sammen med vennerne på Windows. Op til fem i et opkald, uden konto og uden egen server.

## Hent programmet

Hent den nyeste `OpenCall-Setup-….exe` under **Releases** her på siden, og kør den. Programmet er ikke signeret, så Windows advarer sandsynligvis første gang. Vælg "Flere oplysninger" og "Kør alligevel".

Fra version 0.2.0 henter programmet selv nye versioner. De installeres, når programmet lukkes, eller med det samme fra kontaktlisten. Under Indstillinger og Opdateringer kan man selv søge efter en ny. Efter en opdatering viser programmet, hvad der er nyt.

## Kom i gang

1. Vælg et navn og eventuelt et billede eller en GIF. Der er ingen konto, og profilen findes kun på computeren.
2. Tryk "Tilføj kontakt". Send din kontaktkode til en ven, eller indsæt den kode, du har fået. Den anden skal sige ja.
3. Skriv eller ring fra kontakten. "Nyt opkald" ringer til flere på én gang, og under et opkald kan flere ringes op.

4. Tryk på plusset ved "Grupper" for at lave en fast gruppe. Den har sin egen chat og sit eget opkald, som medlemmerne kan hoppe ind og ud af. Alle i en gruppe skal have version 0.6.0 eller nyere. Under de tre prikker kan I give gruppen billede, navnestil, beskrivelse, chatfarve og emoji.

Under et opkald ligger samtalen under billederne, og kanten imellem dem kan trækkes op og ned. Knapperne til opkaldet er nederst til venstre ved din profil. En gruppes medlemmer står til højre for chatten.

Hold musen over en skærmdeling for at stoppe med at se den, både billede og lyd. Er din skærm bredere end den, der deles, kan du zoome ind, så en film i 21:9 fylder den helt ud. Der skæres kun af toppen og bunden.

Når vinduet lukkes, kører OpenCall videre ved uret, så andre kan ringe. Det kan slås fra under indstillinger. En rumkode kan stadig bruges til at mødes med nogen, der ikke er kontakter.

Under Indstillinger og Lyde kan man vælge ringetone, lyden, mens man ringer op, og lyden ved nye beskeder. Der er også lyde til højtiderne.

## Se sammen

Tryk på skærmen med afspil i et opkald. Alle afspiller selv, og OpenCall sørger for, at de er samme sted. Alle kan pause, spole og stoppe.

- **YouTube:** Indsæt et link. Videoen vises i OpenCall.
- **En film på computeren:** Alle skal have deres egen kopi af filen. MP4 og WebM virker bedst.
- **Netflix, Disney+, HBO Max, Prime Video, Viaplay, TV 2 Play, DRTV og SkyShowtime:** De spiller i din egen browser, og alle skal have deres eget abonnement. Browseren skal have OpenCalls udvidelse:

  1. Skriv `edge://extensions` eller `chrome://extensions` i adressefeltet, og slå Udviklertilstand til.
  2. Vælg "Indlæs upakket", og vælg mappen `%APPDATA%\OpenCall\browser-udvidelse`. Under "Se sammen" i OpenCall kan placeringen kopieres.
  3. Åbn filmen i browseren, og tryk på afspil. Vælg den derefter under "Se sammen". De andre får et link til den samme film.

Udvidelsen læser kun, hvilken film der er åben, og hvor langt den er, og kan kun trykke på afspil, pause og spole. Den taler kun med OpenCall på samme computer. Tjenesternes kopibeskyttelse røres ikke. Tjenesterne kan ændre deres sider, så udvidelsen skal rettes.

## Sådan hænger det sammen

- **Profilen** er en hemmelig nøgle i `%APPDATA%/OpenCall/profile.json`. Windows krypterer den til den bruger, der er logget ind, så en kopi af filen ikke kan bruges på en anden computer. Kontaktkoden er den tilhørende offentlige nøgle. Går computeren tabt, skal man bruge sin sikkerhedskopi eller oprette en ny profil.
- **Beskeder, online-status og opkaldsanmodninger** går krypteret gennem flere gratis Nostr-servere på én gang, ikke direkte. Kun modtageren kan læse dem. Serverne kan se, hvilken nøgle der modtager noget, men ikke indholdet eller hvem der sendte det.
- **Tor:** Al trafik til Nostr-serverne går gennem Tor, både beskeder og det at finde hinanden i et opkald, så serverne ikke kan se IP-adresser. Tor følger med programmet og startes af det. Kan Tor ikke forbinde, bliver intet sendt udenom. Programmet siger til, og Tor kan slås fra under Indstillinger og Privatliv. Lyd, billede og filer går direkte, og opdateringer hentes direkte fra GitHub.
- **Profilens udseende:** Navn, stil og et stillbillede følger med beskederne til kontakterne. En GIF laves om til en lille animation på højst 4 MB, som kontakterne henter direkte fra dig, når I begge er online. Andre, man møder i en gruppe eller med en rumkode, ser stillbilledet. Skrifttyperne følger med programmet, så intet hentes udefra.
- **Grupper** har ingen ejer og ligger ikke på en server. Hver besked sendes til hvert medlem for sig sammen med gruppens navn og medlemmer, og alle medlemmer kan tilføje og fjerne andre. Der kan være 10 i en gruppe.
- **Gruppens udseende** kan ændres af alle medlemmer, og den nyeste ændring af hver del vinder. Billedet sendes krypteret til medlemmerne, når det skiftes. En GIF hentes direkte fra et medlem, der har den og er online, så det medlem og du kan se hinandens IP-adresser. Medlemmer med en version før 0.10.0 ser gruppen som før.
- **Er modtageren offline,** bliver serverne bedt om at gemme beskeden i 30 dage. Det er de ikke forpligtet til, så afsenderens program sender den igen, indtil modtagerens program har bekræftet den.
- **Samtalerne** ligger krypteret (AES-256) i programmets mappe på hver computer, med en nøgle lavet ud fra profilens hemmelige nøgle. Tidspunkter og kontaktkoder ligger ukrypteret. Det beskytter en stjålet disk eller en kopi af mappen, men ikke mod en, der sidder ved computeren med din Windows-bruger åben.
- **Sikkerhedskopien** (`.ocbackup`) rummer profil, kontakter og samtaler og kan kun åbnes med gendannelsesnøglen. Den opdateres én gang i døgnet, når OpenCall kører. Brug kun profilen på én computer ad gangen.
- **Billeder i chatten** hentes direkte fra afsenderen, når begge er online. De ligger krypteret i programmets mappe og slettes efter 30 dage, hvis man ikke vælger andet.
- **Din GIF-samling** ligger krypteret i programmets mappe, til du selv sletter den. Den er ikke med i sikkerhedskopien. Når du sender en GIF, får modtageren en kopi som et almindeligt billede. De navne, du giver dine GIF'er, bliver på din computer.
- **Delte filer** bliver liggende på afsenderens computer. De udvalgte kontakter henter dem direkte derfra, og en afbrudt overførsel fortsætter, hvor den slap. Er filen ændret siden, skal den deles igen. Når alle har hentet filen, stopper delingen af sig selv, og originalen bliver liggende. Under et opkald begrænses hastigheden, så lyd og billede går først.

- **At finde hinanden i et opkald:** Et opkald er et rum med en hemmelig kode, som følger med anmodningen. Alle med koden mødes gennem gratis, offentlige Nostr-servere (biblioteket Trystero). Beskederne er krypteret med rumkoden, så serverne ikke kan læse navne, adresser eller koden.
- **Opkaldet:** Lyd og video går krypteret direkte mellem deltagerne med WebRTC. Alle sender til alle, så upload stiger med antallet af deltagere. Derfor kan der højst være fem. OpenCall sender kun det, de andre kigger på, og i den størrelse de ser det. Under indstillinger kan man sætte en grænse for sin upload.
- **Støjfjernelse** sker på computeren med RNNoise. Lyden går urørt igennem, når den og de andre lydindstillinger er slået fra.
- **Ringen om en person** lyser, når der bliver sendt lyd, der er til at høre (over cirka -50 dB). Har man sat en støjgrænse, lyser ens egen ring for alt, der slipper over den.
- **Genveje** som tryk for at tale virker også, når et andet program er forrest. Windows bliver kun bedt om at fortælle om taster, mens et opkald er i gang, og kun de valgte genveje bruges til noget.
- **Begrænsning:** Nogle netværk blokerer direkte forbindelser. Så skal der en TURN-server til, som tilføjes i `src/renderer/config.js`.
- **Privatliv:** Deltagerne i et rum kan se hinandens IP-adresser, og det kan kontakter også, når de henter billeder, GIF'er og filer fra hinanden. Det følger af at forbinde direkte. For at finde sin egen adresse spørger programmet en STUN-server hos Cloudflare eller Google, som dermed også ser den.

## Kvalitet

| | Opløsning | Billeder/sek. | Maks. bitrate pr. modtager |
|---|---|---|---|
| Kamera | op til 1920×1080 | 30 | 8 Mbit/s |
| Skærm, flydende | skærmens egen | op til 60 | 25 Mbit/s |
| Skærm, skarp | skærmens egen | op til 30 | 15 Mbit/s |
| Stemme | Opus 48 kHz | | 128 kbit/s |
| Computerens lyd | Opus 48 kHz stereo | | 256 kbit/s |

Når forbindelsen eller computeren ikke kan følge med, går OpenCall ned til et af få faste trin og bliver der. Kamera og flydende skærmdeling beholder antallet af billeder og bliver mindre, og skarp skærmdeling beholder størrelsen og sender færre billeder. Bitraten holdes lidt under det, forbindelsen kan bære (`src/renderer/pace.js`). Står skærmen stille, gentages det sidste billede, og det fylder næsten ingenting. Tallene ændres i `src/renderer/config.js`.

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
    npm run test:groups    # fem programmer i en gruppe
    npm run test:profile   # GIF, tilpasning af billedet og navnets stil
    npm run test:group-look # billede, stil og farver til en gruppe
    npm run test:gifs      # ens egen samling af GIF'er
    npm run test:sounds    # alle ringetoner og beskedlyde, og hvornår de høres
    npm run test:menu      # menu, opkald, chat og knapper under et opkald, i flere vinduesstørrelser
    npm run test:viewing   # stoppe med at se en skærmdeling, og zoome ind på den
    npm run test:voice     # støjfjernelse, støjgrænse, ringen om en selv og genveje (Linux: kræver xdotool)
    npm run test:watch     # se sammen, med udvidelsen i en browser mod efterlignede tjenester
    npm run test:files     # billeder, delte filer, kryptering og sikkerhedskopi
    npm run test:settings  # indstillinger, opdateringer og nyheder
    npm run test:tor       # intet går uden om Tor (med en efterligning af Tor)
    npm run test:screen    # deler en rigtig skærm
    npm run test:quality   # måler opløsning, bitrate og stereolyd (kræver Chrome)
    node test/youtube.mjs  # et rigtigt klip fra YouTube (kræver internet)
    node test/upgrade.mjs  # fra en ældre version til denne, se filen
    npm run dist           # henter Tor og bygger installationsfilen i release/

`npm start` bruger kun Tor, hvis `OPENCALL_TOR` peger på programmet, for eksempel `OPENCALL_TOR=/usr/sbin/tor npm start`. Tor-versionen står i `scripts/tor.mjs` og skal hæves med jævne mellemrum, da den kun opdateres sammen med OpenCall.

## Filer

- `src/main/` er Electron-delen: vindue, tilladelser og valg af skærm.
- `src/renderer/session.js` er opkaldet: hvem er med, og hvad er deres status.
- `src/renderer/link.js` er den direkte forbindelse til én person.
- `src/renderer/people.js` er kontakter, grupper og chat, og `ringer.js` er opkaldsanmodninger. Begge testes uden net i `test/people.test.mjs`.
- `src/renderer/groups.js`, `group-calls.js` og `changes.js` er grupper, deres opkald, og ændringer af beskeder.
- `src/renderer/voice.js`, `voice-worklet.js` og `gate.js` er vores egen mikrofon, `scope.js` er grafen over den, og `upload.js` fordeler det, vi sender.
- `src/renderer/watch.js` holder afspilningen ens, `players.js` er de tre slags afspillere, og `sites.js` er listen over tjenester. `src/main/bridge.cjs` er forbindelsen til browseren, og `extension/` er udvidelsen.
- `src/renderer/files.js` og `transfer.js` er billeder og delte filer. `vault.js` og `db.js` er krypteringen på computeren og sikkerhedskopien.
- `src/renderer/gifs.js` er ens egen samling af GIF'er ved tekstfeltet.
- `src/renderer/tones.js` er alle ringetoner og beskedlyde. De er skrevet som noder og laves af programmet selv, så der er ingen lydfiler. Melodierne er vores egne eller så gamle, at ingen ejer dem. `sound.js` afspiller dem.
- `src/renderer/looks.js` er navnets stil og skrifttyperne, `style-editor.js` er der, man vælger den, `cropper.js` tilpasser billedet, og `motion.js` laver og afspiller animationen.
- `src/renderer/mailbox.js` og `envelope.js` er forbindelsen til serverne og krypteringen.
- `src/main/tor.cjs` kører Tor og sender forbindelserne til serverne gennem det.
- `src/renderer/app.js` binder det hele sammen. `call.js`, `talk.js`, `crew.js`, `tile.js` og `settings.js` er brugerfladen.
