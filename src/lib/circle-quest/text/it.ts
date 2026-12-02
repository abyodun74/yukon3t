import type { LedgerText } from "@/lib/circle-quest/lighthouse-ledger";

// Italian, informal "tu" (as src/lib/i18n/it). SERVER-ONLY, see en.ts.
export const ledgerIt: LedgerText = {
  title: "Il registro del faro",
  levels: [
    {
      title: "Le lettere rosse",
      story:
        "Il vecchio guardiano del faro ha lasciato un registro pieno di segreti. La prima pagina nasconde una parola, scritta in cinque lettere rosse con il cifrario del guardiano stesso. Metti insieme i frammenti del tuo Circle, decifra la parola e scrivila.",
    },
    {
      title: "Le quattro lanterne",
      story:
        "La seconda pagina disegna la stanza della lanterna. Ha quattro finestre, rivolte a nord, est, sud e ovest; in senso orario si susseguono in quest'ordine, e dopo l'ovest torna il nord. In ogni finestra c'è una lanterna, numerate da 1 a 4, e ogni lanterna brucia un olio diverso: rosso, verde, blu o bianco. La risposta sono i numeri delle lanterne nelle finestre nord, est, sud e ovest, in quest'ordine (quattro cifre).",
    },
    {
      title: "Il pavimento di piastrelle",
      story:
        "La terza pagina disegna il pavimento della stanza della lampada: nove piastrelle quadrate in tre righe e tre colonne, ognuna con un numero diverso. Le righe si contano dall'alto e le colonne da sinistra.",
    },
    {
      title: "La camminata del guardiano",
      story:
        "La quarta pagina è una mappa dell'isola, una griglia di caselle con la torre vicino a un angolo. Gli appunti del guardiano ripercorrono una camminata che fece dalla torre in una notte di tempesta. Lungo il percorso ha sepolto un forziere.",
    },
    {
      title: "L'ultima pagina",
      story:
        "L'ultima pagina posa una griglia di lettere sulla mappa dell'isola e nasconde un'ultima parola. Ti serviranno tutte le risposte che il tuo Circle ha trovato finora.",
    },
  ],
  lines: {
    l1Cipher: "Sulla prima pagina del registro ci sono cinque lettere scritte in rosso: {letters}.",
    l1Key: "Incisa nell'ottone della lampada c'è la parola chiave del guardiano: {key}.",
    l1Method:
      "Il metodo del guardiano: scrivi la parola chiave sotto la parola segreta, ripetendola quante volte serve. Sposta ogni lettera della parola segreta in avanti nell'alfabeto dalla A alla Z di tante posizioni quanto il posto della sua lettera chiave (A = 1, B = 2 … Z = 26), ripartendo dalla A dopo la Z. Quello che ottieni è ciò che lui scrisse in rosso.",
    l1Example: "Per esempio, con la lettera chiave {key} sotto, la lettera {plain} diventa {cipher}.",
    l2ClockwiseAfter:
      "In senso orario, la finestra subito dopo quella della lanterna {a} contiene la lanterna {b}.",
    l2LanternColour: "La lanterna {n} brucia olio {colour}.",
    l2ColourHigher: "La lanterna che brucia olio {colour1} ha un numero più alto di quella che brucia olio {colour2}.",
    l2Opposite: "Le lanterne {a} e {b} sono rivolte in direzioni opposte.",
    l2NotWindow: "La lanterna {n} non è nella finestra {window}.",
    l2ColourOpposite: "Le lanterne che bruciano olio {colour1} e olio {colour2} sono rivolte in direzioni opposte.",
    l2SumWindows: "I numeri delle lanterne nelle finestre {window1} e {window2} sommati fanno {total}.",
    l2ColourWindow: "La lanterna che brucia olio {colour} è appesa alla finestra {window}.",
    l3Tile: "La piastrella in riga {row}, colonna {column} mostra il numero {number}.",
    l3Rule:
      "Il guardiano ha posato le piastrelle in modo che ogni riga, ogni colonna ed entrambe le diagonali da angolo ad angolo diano lo stesso totale.",
    l3Question: "La risposta è il numero sulla piastrella in riga {row}, colonna {column}.",
    l3Hint:
      "Una nota a margine: in un pavimento così, la piastrella centrale vale sempre un terzo del totale di ogni riga.",
    l4Start: "Il guardiano lasciò la torre dalla casella {cell}, rivolto alla direzione {bearing}°.",
    l4Straight: "Camminò per {steps} caselle dritto davanti a sé.",
    l4TurnRight: "Si girò di {degrees}° verso destra, poi camminò per {steps} caselle.",
    l4TurnLeft: "Si girò di {degrees}° verso sinistra, poi camminò per {steps} caselle.",
    l4Continued: "La seconda metà della camminata, ripartendo da dove era finita la prima:",
    l4Grid:
      "Le colonne della mappa sono indicate con le lettere dalla A alla H da ovest a est, e le righe numerate da 1 a 8 da sud a nord.",
    l4Bearings:
      "Le direzioni si misurano in senso orario a partire dal nord: 0° è il nord, 90° l'est, 180° il sud e 270° l'ovest. Rivolti a 45°, 135°, 225° o 315°, ogni passo sposta di una casella in diagonale (una colonna e una riga insieme). Ogni giro si fa sul posto, prima di camminare.",
    l4Question:
      "Seppellì il forziere sull'unica casella su cui la camminata passò due volte (la casella della torre conta). La risposta è quella casella, prima la lettera della colonna e poi il numero della riga, scritta come {example}.",
    l5TopHalf: "La metà superiore dell'ultima pagina (colonne dalla A alla H, da sinistra a destra):",
    l5BottomHalf: "La metà inferiore dell'ultima pagina (colonne dalla A alla H, da sinistra a destra):",
    l5Row: "Riga {row}: {letters}",
    l5Start:
      "Parti dalla casella in cui è stato sepolto il forziere (la risposta del livello 4). La griglia di lettere usa le stesse caselle della mappa dell'isola.",
    l5Moves:
      "Usa la risposta del livello 2 come quattro mosse, una cifra ciascuna: spostati di quel numero di caselle verso nord, poi verso est, poi verso sud, poi verso ovest. Poi spostati verso nord di tante caselle quante dice la risposta del livello 3. Quando una mossa esce dal bordo della mappa, continua dal bordo opposto.",
    l5Read: "Annota la lettera della casella in cui finisce ciascuna delle cinque mosse, in ordine.",
    l5Decode:
      "Annulla il cifrario del guardiano del livello 1, usando la risposta del livello 1 come parola chiave: sposta ogni lettera indietro nell'alfabeto dalla A alla Z di tante posizioni quanto il posto della sua lettera chiave (A = 1, B = 2 … Z = 26), ripartendo dalla Z prima della A. Le cinque lettere che ottieni sono la risposta finale.",
  },
  vocab: {
    north: "nord",
    east: "est",
    south: "sud",
    west: "ovest",
    red: "rosso",
    green: "verde",
    blue: "blu",
    white: "bianco",
  },
};
