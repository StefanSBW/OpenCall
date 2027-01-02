/**
 * What is new in each version, newest first. It is shown once after an update, and can be found under settings.
 * Every new version needs an entry here; test/news.test.mjs checks that the one in package.json has it.
 */
export const NEWS = [
  {
    version: '0.14.0',
    items: [
      ['Stop med at se en skærmdeling', 'Hold musen over skærmdelingen, og tryk på Stop med at se. Så stopper både billede og lyd, og det sparer på forbindelsen. Tryk på Se med igen, når du vil tilbage.'],
      ['Zoom ind på brede film', 'Deler nogen en film i 21:9 fra en almindelig skærm, kan du trykke på Zoom ind, så den fylder din brede skærm uden sorte kanter.'],
      ['Intet i vejen i fuld skærm', 'Navn og knapper forsvinder, når musen har været stille et øjeblik.']
    ]
  },
  {
    version: '0.13.0',
    items: [
      ['Vælg dine egne lyde', 'Der er nu mange lyde at vælge imellem, når nogen ringer til dig, når du selv ringer op, og når du får en besked. Find dem under Indstillinger og Lyde, og hør dem, før du vælger.'],
      ['Lyde til højtiderne', 'Jul, nytår, fastelavn, valentinsdag, påske, sankthans og halloween har deres egne.'],
      ['Ny lyd ved beskeder', 'OpenCall har fået sin egen beskedlyd, som du kan skrue op og ned for. Du kan vælge Windows’ lyd igen samme sted.']
    ]
  },
  {
    version: '0.12.0',
    items: [
      ['Opkald og chat på én gang', 'Opkaldet ligger øverst med samtalen under. Træk i kanten mellem dem for at give den ene mere plads, eller skjul chatten med taleboblen.'],
      ['Dine knapper samlet ét sted', 'Nederst til venstre finder du din profil og indstillinger og under et opkald også mikrofon, lyd, kamera, skærmdeling og læg på.'],
      ['Se, hvem der er med', 'En gruppes medlemmer står til højre for chatten, og du kan se, hvem der er i opkald eller deler skærm.'],
      ['En chat, der er nemmere at følge', 'Alle beskeder står til venstre med navn, billede og tidspunkt.']
    ]
  },
  {
    version: '0.11.0',
    items: [
      ['Din egen GIF-samling', 'Tryk på GIF ved siden af tekstfeltet, og tilføj dine egne fra computeren. Ét tryk sender dem, og du kan give dem navne og søge i dem.'],
      ['Gem andres GIF’er', 'Tryk på de tre prikker ved en GIF i chatten, og vælg Gem i mine GIF’er.']
    ]
  },
  {
    version: '0.10.1',
    items: [
      ['Mere rolig skærmdeling og video', 'Billeder i sekundet og Mbit/s hopper ikke længere op og ned. OpenCall finder en kvalitet, som forbindelsen kan holde, og bliver på den. Det er den, der sender, som skal have den nye version.']
    ]
  },
  {
    version: '0.10.0',
    items: [
      ['Gør gruppen til jeres egen', 'Giv den et billede eller en GIF, en beskrivelse, en ramme og et navn i jeres egen stil. Åbn gruppen, tryk på de tre prikker, og vælg Tilpas gruppen.'],
      ['Jeres egen chat', 'Vælg en farve til samtalen og en emoji til baggrunden. Emojien ligger også først, når I reagerer på en besked.'],
      ['Fælles for alle', 'Alle i gruppen kan ændre udseendet, og alle med denne version ser det samme.']
    ]
  },
  {
    version: '0.9.1',
    items: [
      ['Ringen om de andre er mere præcis', 'I nogle opkald viste den ikke helt korte lyde fra de andre, for eksempel et tastatur, selv om du kunne høre dem.']
    ]
  },
  {
    version: '0.9.0',
    items: [
      ['GIF som profilbillede', 'Den bevæger sig, når du er online, og i et opkald, når du taler. Er du offline, står den stille i dæmpede farver. Kontakterne henter den direkte fra dig, når I begge er online.'],
      ['Tilpas dit billede', 'Flyt, zoom og drej billedet, før du bruger det. Billederne er også blevet skarpere.'],
      ['Dit navn på din måde', 'Vælg skrifttype, tykkelse, kursiv og farve, og sæt en farvet ramme om billedet. Tryk på dit navn nederst til venstre.'],
      ['Du bestemmer, hvad du ser', 'Andres stil og GIF’er kan slås fra under Indstillinger og Generelt.']
    ]
  },
  {
    version: '0.8.1',
    items: [
      ['Støjgrænsen tænder selv mikrofonen', 'Træk i stregen, så ser du din lyd med det samme, også uden for et opkald. Mikrofonen slukkes igen, når du forlader indstillingerne.']
    ]
  },
  {
    version: '0.8.0',
    items: [
      ['Menuen bliver stående', 'Kontakter, grupper og filer er på deres plads, også når du er i et opkald. Vælg en samtale, og den åbner ved siden af opkaldet.'],
      ['Ringen viser, hvad de andre hører', 'Den lyser nu også ved korte og svage lyde som et tastatur, hvis de bliver sendt.'],
      ['Se din støjgrænse', 'Under Lyd og billede kan du se din mikrofon på en graf. Træk stregen op over tastaturet og støjen i rummet, så bliver de holdt ude. Den hed før Lydport.']
    ]
  },
  {
    version: '0.7.0',
    items: [
      ['Beskeder gennem Tor', 'Serverne, der bærer jeres beskeder, kan ikke længere se din IP-adresse. Beskederne er lidt længere undervejs. Lyd, billede og filer går stadig direkte.'],
      ['Du bestemmer', 'Kan Tor ikke forbinde på dit netværk, siger OpenCall til. Det kan slås fra under Indstillinger og Privatliv.']
    ]
  },
  {
    version: '0.6.0',
    items: [
      ['Grupper', 'Saml jer i en fast gruppe med fælles chat. Gruppen har sit eget opkald, som I kan hoppe ind og ud af. Der kan være fem i et opkald.'],
      ['Se sammen', 'Tryk på skærmen med afspil i et opkald. YouTube og film, I selv har, vises i OpenCall. Netflix, Disney+, HBO Max og andre kører i din browser med en lille udvidelse. Pause og spoling gælder for alle.'],
      ['Mere i chatten', 'Svar på en besked, reagér med en emoji, ret og slet dine egne, nævn nogen med @, og søg med Ctrl+F.'],
      ['Bedre lyd', 'Kraftig støjfjernelse, lydport, lydstyrke for hver person op til 200 % og en knap, der slår al lyd fra.'],
      ['Genveje', 'Tryk for at tale og andre genveje, som også virker, mens du spiller.'],
      ['Forstyr ikke', 'Slå ringetone og notifikationer fra under Indstillinger, eller slå en enkelt samtale fra.'],
      ['Mere billede for din forbindelse', 'OpenCall sender mindre af det, de andre ikke kigger på. Du kan skjule et billede, vise det i sit eget lille vindue og sætte en grænse for din upload.']
    ]
  },
  {
    version: '0.5.0',
    items: [
      ['Nye indstillinger', 'Alt er samlet ét sted. Du kan blandt andet prøve mikrofon, kamera og højttaler, skrue på ringetonen og vælge, hvilke notifikationer du får.'],
      ['Søg selv efter opdateringer', 'Under Indstillinger og Opdateringer kan du se, om du har den nyeste version, og søge efter en ny.'],
      ['Deling stopper af sig selv', 'Når alle har hentet en fil, du deler, holder OpenCall op med at dele den. Din egen fil bliver liggende.'],
      ['Vælg mappe til filer', 'Du bestemmer selv, hvor de filer, du henter fra andre, skal lægges.'],
      ['Det nye efter en opdatering', 'Fra nu af får du sådan en besked her, når OpenCall er blevet opdateret.']
    ]
  },
  {
    version: '0.4.0',
    items: [
      ['Del filer', 'Du vælger, hvem der må hente en fil, og de henter den direkte fra din computer.'],
      ['Billeder og GIF’er i chatten', 'De slettes igen efter 30 dage, medmindre du vælger andet.'],
      ['Krypterede samtaler og sikkerhedskopi', 'Samtalerne ligger krypteret på computeren, og du kan gemme en kopi, som kun din nøgle åbner.']
    ]
  },
  {
    version: '0.3.0',
    items: [
      ['Profil, kontakter og chat', 'Ring direkte til dine kontakter, og skriv sammen.']
    ]
  }
]

const isNewer = (a, b) => {
  const [x, y] = [a, b].map(v => v.split('.').map(Number))
  const i = x.findIndex((n, k) => n !== y[k])
  return i >= 0 && x[i] > y[i]
}

/** The news in the versions after `seen`, up to and including `current`. */
export const newsSince = (seen, current) => NEWS.filter(n => isNewer(n.version, seen) && !isNewer(n.version, current))
