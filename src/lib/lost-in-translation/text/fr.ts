import type { LitLocaleText } from "@/lib/lost-in-translation/concepts";

// SERVER-ONLY (see concepts.ts). Indices en français, formulés comme le dirait un francophone.
export const litFr: LitLocaleText = {
  umbrella: {
    answers: ["parapluie", "pépin"],
    a: [
      "Il a des baleines, mais il ne nage pas.",
      "Replié, il pourrait passer pour une canne.",
      "Un clic sur le bouton et il s'ouvre en grand.",
    ],
    b: [
      "Les bureaux des objets trouvés en ramassent des centaines.",
      "Il sort du porte-manteau dès que le ciel tourne au gris.",
      "Un coup de vent un peu fort le retourne comme une crêpe.",
    ],
  },
  key: {
    answers: ["clé", "clef"],
    a: [
      "Elle tient sur un anneau avec d'autres qui lui ressemblent.",
      "Un de ses bords est taillé en petites dents et en encoches.",
      "Un quart de tour, et quelque chose fait clic.",
    ],
    b: [
      "Sans elle, on peut rester coincé devant sa propre porte.",
      "Un double dort souvent sous le paillasson ou chez un voisin de confiance.",
      "Un serrurier peut la reproduire en quelques minutes.",
    ],
  },
  mirror: {
    answers: ["miroir", "glace"],
    a: [
      "Il rend exactement ce qu'on lui montre.",
      "Derrière le verre, une fine couche d'argent fait tout le travail.",
      "Ce qu'on écrit devant lui revient à l'envers.",
    ],
    b: [
      "En casser un porterait malheur pendant sept ans.",
      "Dans le conte, la reine lui demande qui est la plus belle.",
      "On s'y recoiffe avant de sortir.",
    ],
  },
  pillow: {
    answers: ["oreiller"],
    a: [
      "Moelleux et rectangulaire, rempli de plumes, de mousse ou de fibres.",
      "On change sa taie à peu près chaque semaine.",
      "Certains hôtels en proposent toute une carte, du ferme au douillet.",
    ],
    b: [
      "Les enfants s'en servent pour se bagarrer avant de dormir.",
      "Notre tête y passe environ un tiers de notre vie.",
      "Les nuits de canicule, on le retourne pour trouver le côté frais.",
    ],
  },
  jealousy: {
    answers: ["jalousie", "jaloux", "jalouse"],
    a: [
      "Shakespeare l'appelait le monstre aux yeux verts.",
      "Elle pousse entre l'amour et le manque de confiance en soi.",
      "Elle a perdu Othello.",
    ],
    b: [
      "L'aîné la ressent quand le nouveau bébé accapare toute l'attention.",
      "Elle transforme un sourire anodin adressé à un inconnu en dispute.",
      "La confiance est son meilleur remède.",
    ],
  },
  hope: {
    answers: ["espoir", "espérance"],
    a: [
      "Dans le mythe grec, c'est ce qui est resté au fond de la boîte de Pandore.",
      "On dit qu'il fait vivre.",
      "Il regarde toujours devant, jamais derrière.",
    ],
    b: [
      "C'est ce qui pousse quelqu'un à jouer au loto chaque semaine.",
      "Les médecins se gardent bien d'en donner un faux.",
      "Son contraire, c'est se dire que tout est perdu.",
    ],
  },
  curiosity: {
    answers: ["curiosité", "curieux", "curieuse"],
    a: [
      "On dit qu'elle est un vilain défaut.",
      "Elle fait demander \"pourquoi ?\" à un enfant pour la centième fois.",
      "Les savants et les explorateurs en vivent.",
    ],
    b: [
      "C'est l'envie d'ouvrir une boîte marquée \"ne pas ouvrir\".",
      "Les commérages s'en nourrissent.",
      "Elle pousse certains lecteurs à lire la dernière page en premier.",
    ],
  },
  courage: {
    answers: ["courage", "bravoure", "courageux"],
    a: [
      "Le lion du Magicien d'Oz part à sa recherche.",
      "Ce n'est pas l'absence de peur, c'est agir malgré elle.",
      "On décore ceux qui en ont fait preuve sur les champs de bataille.",
    ],
    b: [
      "Il en faut pour contredire une salle entière.",
      "Il en faut pour sauter du plus haut plongeoir.",
      "On dit qu'il faut le \"prendre à deux mains\".",
    ],
  },
  heavyRain: {
    answers: ["pluie", "averse", "déluge", "pleuvoir", "trombe"],
    a: [
      "Il tombe des cordes.",
      "Il tombe des hallebardes, disaient les anciens.",
      "On se croirait sous une cascade.",
    ],
    b: [
      "Les caniveaux débordent et les rues deviennent des torrents.",
      "On est trempé jusqu'aux os en quelques secondes.",
      "Ça tambourine si fort sur le toit qu'on ne s'entend plus.",
    ],
  },
  expensive: {
    answers: ["cher", "chère", "coûteux", "onéreux", "hors de prix"],
    a: [
      "Ça coûte les yeux de la tête.",
      "Ça coûte un bras.",
      "\"C'est du vol !\", marmonne quelqu'un à la caisse.",
    ],
    b: [
      "Rien qu'à voir l'étiquette, on grimace.",
      "C'est le contraire d'une bonne affaire.",
      "On ne se l'offre que pour une très grande occasion.",
    ],
  },
  idleness: {
    answers: ["paresse", "paresseux", "oisiveté", "flemme", "fainéantise"],
    a: [
      "Se tourner les pouces tout l'après-midi.",
      "Avoir un poil dans la main.",
      "Ne rien faire de ses dix doigts.",
    ],
    b: [
      "C'est l'un des sept péchés capitaux.",
      "Un animal lent, suspendu aux arbres, porte presque son nom.",
      "Son contraire, c'est le travail acharné.",
    ],
  },
  secret: {
    answers: ["secret"],
    a: [
      "\"Vendre la mèche\", c'est le révéler.",
      "Qui le garde jure qu'il sera \"muet comme une tombe\".",
      "\"Motus et bouche cousue !\"",
    ],
    b: [
      "On le chuchote, un doigt sur les lèvres.",
      "Les journaux intimes à petit cadenas sont faits pour eux.",
      "Le confessionnal en entend beaucoup.",
    ],
  },
  practice: {
    answers: ["pratique", "entraînement", "exercice", "s'entraîner"],
    a: [
      "C'est en forgeant qu'on devient forgeron.",
      "Les musiciens lui consacrent des heures de gammes.",
      "Personne ne naît virtuose : c'est comme ça qu'on le devient.",
    ],
    b: [
      "Certains disent que dix mille heures suffisent à faire de vous un expert.",
      "Refaire la même chose encore et encore jusqu'à ce que ça devienne naturel.",
      "Personne ne joue un concerto la première fois qu'il s'assoit au piano.",
    ],
  },
  appearances: {
    answers: ["apparence", "apparences"],
    a: [
      "L'habit ne fait pas le moine.",
      "Tout ce qui brille n'est pas or.",
      "Il ne faut pas se fier à la mine des gens.",
    ],
    b: [
      "Un loup peut se déguiser en agneau.",
      "La première impression peut tromper.",
      "On les voit de l'extérieur, et le proverbe dit qu'elles sont trompeuses.",
    ],
  },
  unity: {
    answers: ["union", "unité", "solidarité"],
    a: [
      "Complétez la devise belge : \"L'___ fait la force.\"",
      "Un bâton seul casse facilement ; un fagot, non.",
      "Un pour tous, tous pour un.",
    ],
    b: [
      "Les abeilles, les fourmis et une bonne chorale en dépendent.",
      "À plusieurs, on va plus loin.",
      "Son contraire, c'est la division.",
    ],
  },
  patience: {
    answers: ["patience", "persévérance", "patient"],
    a: [
      "Petit à petit, l'oiseau fait son nid.",
      "Qui va lentement va sûrement.",
      "La tortue en avait ; le lièvre, non.",
    ],
    b: [
      "Paris ne s'est pas fait en un jour.",
      "Goutte à goutte, l'eau creuse la pierre.",
      "On dit que c'est la mère de toutes les vertus.",
    ],
  },
  pregnant: {
    answers: ["enceinte", "grossesse"],
    a: [
      "Attention : en espagnol, le mot qui ressemble à \"embarrassée\" ne parle pas du tout de gêne.",
      "On dit qu'elle a \"un polichinelle dans le tiroir\".",
      "Ou qu'elle \"attend un heureux événement\".",
    ],
    b: [
      "Le médecin la compte en semaines d'aménorrhée et en trimestres.",
      "Les envies de fraises en plein hiver font partie du cliché.",
      "Elle dure en général neuf mois.",
    ],
  },
  library: {
    answers: ["bibliothèque", "médiathèque"],
    a: [
      "Le mot anglais qui ressemble à \"librairie\" désigne justement ce lieu, pas une boutique.",
      "Ici, rien ne se vend : on emprunte et on rapporte.",
      "On y entre avec une carte à son nom.",
    ],
    b: [
      "Le silence y est de rigueur, et un \"chut\" sévère le rappelle.",
      "Ses rayonnages suivent la numérotation de Melvil Dewey.",
      "Un retard pouvait coûter une petite amende.",
    ],
  },
  currently: {
    answers: ["actuellement", "maintenant", "en ce moment", "aujourd'hui", "de nos jours"],
    a: [
      "L'anglais \"actually\" lui ressemble, mais veut dire \"en fait\".",
      "Il décrit les choses telles qu'elles sont à notre époque, pas telles qu'elles étaient.",
      "C'est le contraire d'\"autrefois\".",
    ],
    b: [
      "Un présentateur du journal télévisé l'emploie pour une situation toujours en cours.",
      "Complétez : \"Elle habite ___ à Lisbonne.\"",
      "Un CV demande ce que vous faites à ce stade de votre carrière.",
    ],
  },
  factory: {
    answers: ["usine", "fabrique"],
    a: [
      "En espagnol, le mot qui la désigne ressemble à l'anglais \"fabric\", qui veut dire tissu.",
      "Ses hautes cheminées fumantes étaient le symbole de la révolution industrielle.",
      "Les ouvriers y pointaient au son de la sirène.",
    ],
    b: [
      "Le travail à la chaîne y est né.",
      "On y produit des objets par milliers.",
      "Son atelier est rempli de machines et de tapis roulants.",
    ],
  },
};
