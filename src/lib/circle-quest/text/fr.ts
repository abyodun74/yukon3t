import type { LedgerText } from "@/lib/circle-quest/lighthouse-ledger";

// French, formal "vous", non-breaking space (U+00A0) before ":" (as src/lib/i18n/fr). SERVER-ONLY, see en.ts.
export const ledgerFr: LedgerText = {
  title: "Le registre du phare",
  levels: [
    {
      title: "Les lettres rouges",
      story:
        "Le vieux gardien du phare a laissé un registre rempli de secrets. Sa première page cache un mot, écrit en cinq lettres rouges avec le chiffre du gardien lui-même. Rassemblez les fragments de votre Circle, déchiffrez le mot et saisissez-le.",
    },
    {
      title: "Les quatre lanternes",
      story:
        "La deuxième page dessine la salle de la lanterne. Elle a quatre fenêtres, tournées vers le nord, l'est, le sud et l'ouest ; dans le sens des aiguilles d'une montre, elles se suivent dans cet ordre, et après l'ouest revient le nord. Chaque fenêtre abrite une lanterne, numérotée de 1 à 4, et chaque lanterne brûle une huile différente : rouge, verte, bleue ou blanche. La réponse est la suite des numéros des lanternes des fenêtres nord, est, sud et ouest, dans cet ordre (quatre chiffres).",
    },
    {
      title: "Le sol carrelé",
      story:
        "La troisième page dessine le sol de la salle de la lampe : neuf carreaux carrés en trois rangées et trois colonnes, chacun portant un nombre différent. Les rangées se comptent depuis le haut et les colonnes depuis la gauche.",
    },
    {
      title: "La marche du gardien",
      story:
        "La quatrième page est une carte de l'île, une grille de cases avec la tour près d'un coin. Les notes du gardien retracent une marche qu'il a faite depuis la tour par une nuit de tempête. Quelque part sur ce chemin, il a enterré un coffre.",
    },
    {
      title: "La dernière page",
      story:
        "La dernière page pose une grille de lettres sur la carte de l'île et cache un dernier mot. Il vous faudra toutes les réponses que votre Circle a trouvées jusqu'ici.",
    },
  ],
  lines: {
    l1Cipher: "Sur la première page du registre, cinq lettres sont écrites à l'encre rouge : {letters}.",
    l1Key: "Gravé dans le laiton de la lampe, le mot-clé du gardien : {key}.",
    l1Method:
      "La méthode du gardien : écrivez le mot-clé sous le mot secret, en le répétant autant que nécessaire. Avancez chaque lettre du mot secret dans l'alphabet de A à Z d'autant de rangs que la place de sa lettre-clé (A = 1, B = 2 … Z = 26), en repassant de Z à A. Le résultat est ce qu'il a écrit en rouge.",
    l1Example: "Par exemple, avec la lettre-clé {key} en dessous, la lettre {plain} devient {cipher}.",
    l2ClockwiseAfter:
      "Dans le sens des aiguilles d'une montre, la fenêtre qui suit celle de la lanterne {a} abrite la lanterne {b}.",
    l2LanternColour: "La lanterne {n} brûle de l'huile {colour}.",
    l2ColourHigher:
      "La lanterne qui brûle de l'huile {colour1} porte un numéro plus grand que celle qui brûle de l'huile {colour2}.",
    l2Opposite: "Les lanternes {a} et {b} sont tournées dans des directions opposées.",
    l2NotWindow: "La lanterne {n} n'est pas à la fenêtre {window}.",
    l2ColourOpposite:
      "Les lanternes qui brûlent de l'huile {colour1} et de l'huile {colour2} sont tournées dans des directions opposées.",
    l2SumWindows: "Les numéros des lanternes des fenêtres {window1} et {window2} font {total} au total.",
    l2ColourWindow: "La lanterne qui brûle de l'huile {colour} est suspendue à la fenêtre {window}.",
    l3Tile: "Le carreau de la rangée {row}, colonne {column} porte le nombre {number}.",
    l3Rule:
      "Le gardien a posé les carreaux de sorte que chaque rangée, chaque colonne et les deux diagonales d'un coin à l'autre fassent le même total.",
    l3Question: "La réponse est le nombre du carreau de la rangée {row}, colonne {column}.",
    l3Hint:
      "Une note dans la marge : sur un tel sol, le carreau du centre vaut toujours le tiers du total de chaque rangée.",
    l4Start: "Le gardien a quitté la tour sur la case {cell}, tourné vers le cap {bearing}°.",
    l4Straight: "Il a fait {steps} cases tout droit.",
    l4TurnRight: "Il a tourné de {degrees}° vers sa droite, puis a fait {steps} cases.",
    l4TurnLeft: "Il a tourné de {degrees}° vers sa gauche, puis a fait {steps} cases.",
    l4Continued: "La seconde moitié de la marche, à partir de l'endroit où la première s'est arrêtée :",
    l4Grid:
      "Les colonnes de la carte sont désignées par les lettres A à H d'ouest en est, et ses rangées numérotées de 1 à 8 du sud au nord.",
    l4Bearings:
      "Les caps se mesurent dans le sens des aiguilles d'une montre depuis le nord : 0° est le nord, 90° l'est, 180° le sud et 270° l'ouest. Tourné vers 45°, 135°, 225° ou 315°, chaque pas avance d'une case en diagonale (une colonne et une rangée à la fois). Chaque virage se fait sur place, avant de marcher.",
    l4Question:
      "Il a enterré le coffre sur la seule case où sa marche est passée deux fois (la case de la tour compte). La réponse est cette case, la lettre de la colonne puis le numéro de la rangée, écrite comme {example}.",
    l5TopHalf: "La moitié haute de la dernière page (colonnes A à H, de gauche à droite) :",
    l5BottomHalf: "La moitié basse de la dernière page (colonnes A à H, de gauche à droite) :",
    l5Row: "Rangée {row} : {letters}",
    l5Start:
      "Partez de la case où le coffre a été enterré (la réponse du niveau 4). La grille de lettres utilise les mêmes cases que la carte de l'île.",
    l5Moves:
      "Utilisez la réponse du niveau 2 comme quatre déplacements, un chiffre chacun : avancez d'autant de cases vers le nord, puis vers l'est, puis vers le sud, puis vers l'ouest. Avancez ensuite vers le nord d'autant de cases que la réponse du niveau 3. Quand un déplacement sort de la carte, continuez depuis le bord opposé.",
    l5Read: "Notez la lettre de la case où se termine chacun des cinq déplacements, dans l'ordre.",
    l5Decode:
      "Défaites le chiffre du gardien du niveau 1, avec la réponse du niveau 1 comme mot-clé : reculez chaque lettre dans l'alphabet de A à Z d'autant de rangs que la place de sa lettre-clé (A = 1, B = 2 … Z = 26), en repassant de A à Z. Les cinq lettres obtenues sont la réponse finale.",
  },
  vocab: {
    north: "nord",
    east: "est",
    south: "sud",
    west: "ouest",
    red: "rouge",
    green: "verte",
    blue: "bleue",
    white: "blanche",
  },
};
