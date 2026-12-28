/**
 * What is new in each version, newest first. It is shown once after an update, and can be found under settings.
 * Every new version needs an entry here; test/news.test.mjs checks that the one in package.json has it.
 */
export const NEWS = [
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
