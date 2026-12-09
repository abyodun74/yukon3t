/*
 * Keyword and emoji signals for "suggest a background" (suggest-post-background.ts). Pure data, no network, no AI:
 * a draft is matched against these short lists in the nine app languages. Words are written naturally (accents,
 * Arabic hamza forms, Devanagari nukta); the matcher normalizes both sides the same way, so spelling the list
 * either way works. Only whole words are matched (never substrings of a longer Latin word), and words that mean
 * something different in another supported language are left out on purpose (e.g. German "gift", Spanish "son").
 */

export const MOODS = [
  "birthday",
  "faith",
  "love",
  "celebration",
  "greeting",
  "sad",
  "angry",
  "holiday",
  "motivation",
  "joy",
  "nature",
  "calm",
] as const;

export type Mood = (typeof MOODS)[number];

export const WORD_LANGUAGES = ["en", "es", "fr", "de", "it", "pt", "sw", "hi", "ar"] as const;
export type WordLanguage = (typeof WORD_LANGUAGES)[number];

type Words = Record<Mood, readonly string[]>;

export const MOOD_WORDS: Record<WordLanguage, Words> = {
  en: {
    birthday: ["birthday", "bday", "hbd", "birthdays"],
    greeting: ["good morning", "good night", "goodmorning", "goodnight", "sunrise"],
    faith: ["pray", "prayer", "prayers", "blessed", "blessing", "blessings", "faith", "church", "amen", "jesus", "allah", "scripture", "worship", "hallelujah", "bible", "quran", "mosque", "dua"],
    love: ["love", "loved", "loving", "heart", "hearts", "romantic", "romance", "sweetheart", "darling", "valentine", "valentines", "crush", "soulmate", "kiss", "kisses", "xoxo", "adore"],
    celebration: ["congratulations", "congrats", "celebrate", "celebrating", "celebration", "hooray", "yay", "cheers", "graduation", "graduated", "wedding", "anniversary", "engaged", "promoted"],
    sad: ["sad", "miss", "missing", "cry", "crying", "lonely", "heartbroken", "depressed", "tears", "goodbye", "loss"],
    angry: ["angry", "furious", "hate", "rage", "annoyed", "outrage", "outraged", "disgusting", "frustrated", "unacceptable"],
    holiday: ["christmas", "xmas", "eid", "ramadan", "diwali", "easter", "hanukkah", "thanksgiving", "kwanzaa", "holiday", "holidays", "halloween", "mubarak"],
    motivation: ["goal", "goals", "success", "hustle", "grind", "dream", "dreams", "believe", "motivation", "inspire", "inspiration", "discipline", "focus", "progress", "determination"],
    joy: ["happy", "joy", "joyful", "grateful", "thankful", "thanks", "smile", "laugh", "fun", "sunshine", "wonderful", "amazing", "awesome", "excited", "lucky", "delighted", "thank"],
    nature: ["nature", "garden", "flowers", "flower", "forest", "tree", "trees", "spring", "plant", "plants", "mountain", "mountains", "hiking", "rain", "summer"],
    calm: ["calm", "peace", "peaceful", "relax", "relaxing", "quiet", "serene", "breathe", "gentle", "sunset", "ocean", "sea", "meditation", "mindful", "stillness"],
  },
  es: {
    birthday: ["cumpleaños", "cumple", "cumples"],
    greeting: ["buenos días", "buenas noches", "buenas tardes", "amanecer"],
    faith: ["oración", "rezar", "bendecido", "bendecida", "bendiciones", "fe", "iglesia", "amén", "jesús", "alá", "biblia", "mezquita"],
    love: ["amor", "amo", "corazón", "cariño", "beso", "besos", "enamorado", "enamorada", "romántico", "querido", "querida"],
    celebration: ["felicidades", "enhorabuena", "celebrar", "celebramos", "brindis", "graduación", "boda"],
    sad: ["triste", "tristeza", "llorar", "lloro", "extraño", "soledad", "dolor", "pérdida", "adiós", "lágrimas"],
    angry: ["enojado", "enojada", "furioso", "furiosa", "rabia", "odio", "harto", "harta", "indignante", "ira", "bronca"],
    holiday: ["navidad", "pascua", "ramadán", "diwali", "vacaciones", "nochebuena", "nochevieja", "festivo", "halloween"],
    motivation: ["meta", "metas", "éxito", "sueño", "sueños", "disciplina", "esfuerzo", "constancia", "motivación", "inspiración", "progreso"],
    joy: ["feliz", "alegría", "alegre", "gracias", "sonrisa", "risa", "diversión", "genial", "increíble", "emocionado", "emocionada", "agradecido", "agradecida"],
    nature: ["naturaleza", "jardín", "flores", "flor", "bosque", "árbol", "árboles", "primavera", "verano", "montaña", "lluvia", "campo"],
    calm: ["calma", "paz", "tranquilo", "tranquila", "relajar", "relajado", "silencio", "sereno", "respira", "meditación", "atardecer", "mar"],
  },
  fr: {
    birthday: ["anniversaire", "anniv"],
    greeting: ["bonjour", "bonne nuit", "bonne journée", "bonsoir"],
    faith: ["prière", "prier", "béni", "bénie", "bénédiction", "foi", "église", "amen", "jésus", "allah", "bible", "mosquée"],
    love: ["amour", "aime", "aimer", "cœur", "coeur", "chéri", "chérie", "câlin", "bisous", "romantique", "amoureux", "amoureuse"],
    celebration: ["félicitations", "bravo", "célébrer", "célébrons", "santé", "diplôme", "mariage"],
    sad: ["triste", "tristesse", "pleurer", "pleure", "manque", "solitude", "chagrin", "adieu", "larmes"],
    angry: ["colère", "furieux", "furieuse", "énervé", "énervée", "haine", "marre", "inacceptable", "scandaleux", "rage", "agacé"],
    holiday: ["noël", "pâques", "ramadan", "diwali", "vacances", "réveillon", "hanouka", "halloween"],
    motivation: ["objectif", "objectifs", "succès", "rêve", "rêves", "discipline", "effort", "motivation", "inspiration", "progrès", "persévérance"],
    joy: ["heureux", "heureuse", "joie", "merci", "sourire", "rire", "amusant", "génial", "incroyable", "reconnaissant", "contente"],
    nature: ["nature", "jardin", "fleurs", "fleur", "forêt", "arbre", "arbres", "printemps", "été", "montagne", "pluie", "campagne"],
    calm: ["calme", "paix", "tranquille", "détente", "détendre", "silence", "serein", "respire", "méditation", "zen"],
  },
  de: {
    birthday: ["geburtstag", "geburtstagskind", "geburtstage"],
    greeting: ["guten morgen", "gute nacht", "guten abend", "sonnenaufgang"],
    faith: ["beten", "gebet", "gesegnet", "segen", "glaube", "kirche", "amen", "jesus", "allah", "bibel", "moschee"],
    love: ["liebe", "lieb", "liebling", "herz", "herzen", "verliebt", "romantisch", "kuss", "küsse", "schatz"],
    celebration: ["glückwunsch", "herzlichen", "gratulation", "gratuliere", "feiern", "feier", "prost", "abschluss", "hochzeit", "jubiläum"],
    sad: ["traurig", "weinen", "vermisse", "einsam", "schmerz", "abschied", "tränen", "verlust"],
    angry: ["wütend", "sauer", "wut", "hass", "genervt", "unerhört", "empörend", "zorn"],
    holiday: ["weihnachten", "ostern", "ramadan", "diwali", "urlaub", "ferien", "silvester", "neujahr", "halloween", "hanukkah"],
    motivation: ["ziel", "ziele", "erfolg", "traum", "träume", "disziplin", "fleiß", "motivation", "inspiration", "fortschritt", "durchhalten"],
    joy: ["glücklich", "freude", "froh", "dankbar", "danke", "lächeln", "lachen", "spaß", "toll", "wunderbar", "großartig", "aufgeregt", "dank"],
    nature: ["natur", "garten", "blumen", "blume", "wald", "baum", "bäume", "frühling", "sommer", "berg", "berge", "regen", "wandern"],
    calm: ["ruhe", "ruhig", "frieden", "entspannen", "entspannt", "stille", "gelassen", "atmen", "meditation", "sonnenuntergang", "meer"],
  },
  it: {
    birthday: ["compleanno", "compleanni"],
    greeting: ["buongiorno", "buonanotte", "buona notte", "buonasera"],
    faith: ["preghiera", "pregare", "benedetto", "benedetta", "benedizione", "fede", "chiesa", "amen", "gesù", "allah", "bibbia", "moschea"],
    love: ["amore", "amo", "cuore", "tesoro", "innamorato", "innamorata", "romantico", "bacio", "baci"],
    celebration: ["congratulazioni", "auguri", "festeggiare", "festeggiamo", "brindisi", "laurea", "matrimonio", "evviva"],
    sad: ["triste", "tristezza", "piangere", "piango", "manchi", "solitudine", "dolore", "addio", "lacrime", "perdita"],
    angry: ["arrabbiato", "arrabbiata", "furioso", "furiosa", "rabbia", "odio", "stufo", "stufa", "inaccettabile", "furia", "irritato"],
    holiday: ["natale", "pasqua", "ramadan", "diwali", "vacanze", "capodanno", "ferragosto", "halloween", "befana"],
    motivation: ["obiettivo", "obiettivi", "successo", "sogno", "sogni", "disciplina", "impegno", "motivazione", "ispirazione", "progresso", "costanza"],
    joy: ["felice", "gioia", "contento", "contenta", "grazie", "sorriso", "ridere", "divertente", "fantastico", "incredibile", "emozionato", "emozionata", "grato", "grata"],
    nature: ["natura", "giardino", "fiori", "fiore", "foresta", "bosco", "albero", "alberi", "primavera", "estate", "montagna", "pioggia"],
    calm: ["calma", "pace", "tranquillo", "tranquilla", "rilassare", "silenzio", "sereno", "respira", "meditazione", "tramonto", "mare"],
  },
  pt: {
    birthday: ["aniversário", "niver", "aniversários"],
    greeting: ["bom dia", "boa noite", "boa tarde", "amanhecer"],
    faith: ["oração", "orar", "abençoado", "abençoada", "bênção", "fé", "igreja", "amém", "jesus", "alá", "bíblia", "mesquita"],
    love: ["amor", "amo", "coração", "beijo", "beijos", "apaixonado", "apaixonada", "romântico", "namorado", "namorada", "querido", "querida"],
    celebration: ["parabéns", "felicitações", "comemorar", "comemoração", "brinde", "formatura", "casamento"],
    sad: ["triste", "tristeza", "chorar", "choro", "saudade", "solidão", "dor", "adeus", "lágrimas", "perda"],
    angry: ["raiva", "furioso", "furiosa", "ódio", "irritado", "irritada", "inaceitável", "revoltado"],
    holiday: ["natal", "páscoa", "ramadã", "diwali", "férias", "réveillon", "halloween", "hanukkah"],
    motivation: ["meta", "metas", "sucesso", "sonho", "sonhos", "disciplina", "esforço", "motivação", "inspiração", "progresso", "foco"],
    joy: ["feliz", "alegria", "obrigado", "obrigada", "sorriso", "rir", "diversão", "incrível", "ótimo", "animado", "animada", "grato", "grata"],
    nature: ["natureza", "jardim", "flores", "flor", "floresta", "árvore", "árvores", "primavera", "verão", "montanha", "chuva", "campo"],
    calm: ["calma", "paz", "tranquilo", "tranquila", "relaxar", "silêncio", "sereno", "respire", "meditação", "entardecer", "mar"],
  },
  sw: {
    birthday: ["kuzaliwa", "bethidei"],
    greeting: ["habari za asubuhi", "usiku mwema", "mchana mwema", "alfajiri"],
    faith: ["sala", "kuomba", "ombi", "baraka", "imani", "kanisa", "amina", "yesu", "allah", "biblia", "msikiti", "dua"],
    love: ["upendo", "nakupenda", "penda", "moyo", "mpenzi", "mapenzi", "busu", "kipenzi", "mpendwa"],
    celebration: ["hongera", "hongereni", "sherehe", "kusherehekea", "harusi", "mahafali", "shangwe"],
    sad: ["huzuni", "kulia", "poleni", "upweke", "machozi", "kuaga", "maumivu"],
    angry: ["hasira", "nimekasirika", "kasirika", "chuki", "ghadhabu", "haikubaliki", "kero"],
    holiday: ["krismasi", "pasaka", "ramadhani", "idd", "eid", "diwali", "likizo", "sikukuu"],
    motivation: ["lengo", "malengo", "mafanikio", "ndoto", "nidhamu", "juhudi", "motisha", "msukumo", "maendeleo", "uvumilivu"],
    joy: ["furaha", "nafurahi", "asante", "tabasamu", "kicheko", "kucheka", "burudani", "ajabu", "shukrani"],
    nature: ["asili", "bustani", "maua", "msitu", "mti", "miti", "masika", "kiangazi", "mlima", "mvua", "shamba"],
    calm: ["utulivu", "amani", "tulia", "tulivu", "kupumzika", "kimya", "kutafakari", "machweo", "bahari"],
  },
  hi: {
    birthday: ["जन्मदिन", "जन्मदिवस", "बर्थडे"],
    greeting: ["सुप्रभात", "शुभ रात्रि", "शुभ प्रभात", "शुभ संध्या"],
    faith: ["प्रार्थना", "दुआ", "आशीर्वाद", "आस्था", "मंदिर", "आमीन", "अल्लाह", "वाहेगुरु", "गुरुद्वारा", "मस्जिद", "भक्ति"],
    love: ["प्यार", "प्रेम", "मोहब्बत", "इश्क", "दिल", "चुंबन", "रोमांटिक", "प्रिय"],
    celebration: ["बधाई", "बधाइयाँ", "बधाइयां", "मुबारक", "जश्न", "शादी", "उत्सव"],
    sad: ["उदास", "दुख", "दुःख", "रोना", "आँसू", "आंसू", "अकेला", "अकेली", "विदाई", "ग़म", "गम"],
    angry: ["गुस्सा", "गुस्से", "क्रोध", "नफरत", "नाराज़", "नाराज", "चिढ़"],
    holiday: ["दिवाली", "दीवाली", "होली", "ईद", "क्रिसमस", "रक्षाबंधन", "नवरात्रि", "दशहरा", "छुट्टी", "छुट्टियाँ", "त्योहार", "बैसाखी"],
    motivation: ["लक्ष्य", "सफलता", "सपना", "सपने", "अनुशासन", "मेहनत", "प्रेरणा", "प्रगति", "हिम्मत"],
    joy: ["खुश", "खुशी", "खुशियाँ", "खुशियां", "धन्यवाद", "शुक्रिया", "मुस्कान", "हँसी", "मज़ा", "शानदार", "अद्भुत", "आभार"],
    nature: ["प्रकृति", "बगीचा", "फूल", "जंगल", "पेड़", "बसंत", "पहाड़", "बारिश", "हरियाली"],
    calm: ["शांति", "शांत", "सुकून", "आराम", "ध्यान", "मौन", "सूर्यास्त", "समुद्र", "सागर"],
  },
  ar: {
    birthday: ["ميلاد", "ميلادك", "ميلادي"],
    greeting: ["صباح الخير", "مساء الخير", "تصبح على خير", "شروق"],
    faith: ["دعاء", "صلاة", "اللهم", "بركة", "ايمان", "مسجد", "كنيسة", "استغفر", "الحمد", "سبحان", "قران", "يسوع", "توكل"],
    love: ["حب", "احبك", "عشق", "قلب", "حبيبي", "حبيبتي", "رومانسي", "قبلة", "غرام"],
    celebration: ["مبروك", "تهنئة", "تهاني", "احتفال", "نحتفل", "حفلة", "زفاف", "تخرج", "عرس"],
    sad: ["حزين", "حزن", "بكاء", "ابكي", "اشتقت", "وحيد", "فراق", "وداع", "دموع", "رحيل"],
    angry: ["غضب", "غاضب", "غاضبة", "كره", "زعلان", "استياء", "مستفز", "عصبي"],
    holiday: ["رمضان", "عيد", "الفطر", "الاضحى", "كريسماس", "عطلة", "اجازة"],
    motivation: ["هدف", "اهداف", "نجاح", "حلم", "احلام", "انضباط", "اجتهاد", "تحفيز", "الهام", "تقدم", "عزيمة", "اصرار"],
    joy: ["سعيد", "سعادة", "فرح", "شكرا", "ابتسامة", "ضحك", "ممتع", "رائع", "مذهل", "امتنان", "متحمس"],
    nature: ["طبيعة", "حديقة", "زهور", "ورد", "غابة", "شجرة", "اشجار", "ربيع", "صيف", "جبل", "مطر"],
    calm: ["هدوء", "هادئ", "سلام", "راحة", "استرخاء", "سكينة", "تامل", "غروب", "بحر", "طمانينة"],
  },
};

/** Emoji that carry a mood on their own (variation selectors and skin tones are ignored when matching). */
export const MOOD_EMOJI: Record<Mood, string> = {
  birthday: "🎂🎈🎁🧁🥳🎀",
  greeting: "☕🌞🌙😴🌃",
  faith: "🙏🕌⛪🕍✝☪📿🛐",
  love: "❤💕😍🥰💖💗😘💘💞💓💝🌹💑",
  celebration: "🎉🎊🥂🍾🏆🎓💍🙌👏",
  sad: "😢😭💔😞😔🥀😿🖤",
  angry: "😡🤬💢😠👿",
  holiday: "🎄⛄❄🎅🕎🪔🎆🎃🦃🐣",
  motivation: "💪🔥🚀🎯📈🏅⭐🌟",
  joy: "😀😄😁😊😂🤩😃☀😎",
  nature: "🌳🌱🌻🌿🌲🌸🌼🍃🌷🏔🦋",
  calm: "🌊🧘😌☁🌅🌄🏖🕊",
};

/**
 * Words and emoji of sensitive topics (death, serious illness, violence, abuse, politics and elections, war...). A draft
 * containing any of them is never suggested a background and never gets one automatically: a cheerful color on such
 * text would be wrong, so the person picks one by hand if they want one. Whole words after the same normalisation as
 * the mood words (Arabic prefixes included). Grief words like "funeral" or "condolences" are NOT here: they stay a
 * quiet, chip-only suggestion (mood "sad").
 */
export const SENSITIVE_WORDS: Record<WordLanguage, readonly string[]> = {
  en: ["death", "dead", "died", "dying", "passed", "cancer", "illness", "hospital", "surgery", "accident", "abuse", "abused", "suicide", "murder", "murdered", "war", "attack", "attacked", "election", "elections", "vote", "voting", "voted", "politics", "political", "politician", "president", "government", "protest", "protests", "terror", "terrorist", "terrorism", "shooting", "rape", "assault", "bomb", "killed", "kill", "killing", "violence", "tumor", "tumour", "diagnosis", "chemo", "coffin", "obituary", "tragedy", "disease", "overdose", "rip", "funeral", "burial", "condolences", "grief", "grieving", "mourning", "memorial", "bereaved", "deceased", "miscarriage", "stillborn", "rest in peace", "passed away", "pass away", "we lost", "lost my", "lost our", "in loving memory", "late husband", "late wife", "late father", "late mother", "r i p", "gone too soon", "we have lost", "we ve lost", "i lost", "i have lost", "i ve lost", "lost a", "lost her", "lost his", "lost their", "just lost", "recently lost", "no longer with us", "still here", "wish you were here", "wish you were still", "in heaven", "from heaven", "up in heaven", "looking down on us", "taken too soon", "we said goodbye to", "my late", "the late", "goodbye to grandpa", "goodbye to grandma", "goodbye to dad", "goodbye to mom"],
  es: ["muerte", "muerto", "muerta", "murió", "morir", "fallecido", "fallecida", "falleció", "fallecimiento", "cáncer", "enfermedad", "hospital", "cirugía", "accidente", "abuso", "suicidio", "asesinato", "guerra", "ataque", "elecciones", "elección", "voto", "votar", "política", "político", "presidente", "gobierno", "protesta", "violencia", "tragedia", "tumor", "terrorismo", "violación", "ataúd", "funeral", "entierro", "pésame", "duelo", "luto", "difunto", "difunta", "aborto", "descanse en paz", "que en paz descanse", "en paz descanse", "q e p d", "perdimos a", "he perdido a", "en memoria de", "mi difunto", "mi difunta", "nos dejaste", "nos dejo", "nos ha dejado", "hemos perdido a", "ya no esta con nosotros", "desde el cielo", "en el cielo", "sentimos tu falta", "nos dejo para siempre"],
  fr: ["mort", "morte", "mourir", "décédé", "décédée", "décès", "cancer", "maladie", "hôpital", "chirurgie", "accident", "abus", "suicide", "meurtre", "guerre", "attaque", "élection", "élections", "vote", "voter", "politique", "président", "gouvernement", "manifestation", "violence", "tragédie", "tumeur", "terrorisme", "viol", "cercueil", "obsèques", "funérailles", "condoléances", "deuil", "défunt", "défunte", "enterrement", "repose en paix", "reposez en paix", "paix à son âme", "nous avons perdu", "ai perdu", "à la mémoire de", "feu mon", "fausse couche", "on a perdu", "il a perdu la vie", "elle a perdu la vie", "tu nous manques", "il nous manque", "elle nous manque", "il nous a quittes", "elle nous a quittes", "n est plus la", "au ciel", "du ciel", "nous a quittes"],
  de: ["tod", "tot", "gestorben", "sterben", "krebs", "krankheit", "krankenhaus", "operation", "unfall", "missbrauch", "selbstmord", "suizid", "mord", "krieg", "angriff", "wahl", "wahlen", "politik", "politisch", "präsident", "regierung", "protest", "gewalt", "tragödie", "tumor", "terror", "vergewaltigung", "sarg", "beerdigung", "beileid", "trauer", "trauerfeier", "verstorben", "verstorbene", "nachruf", "fehlgeburt", "ruhe in frieden", "ruhet in frieden", "in liebevoller erinnerung", "in stillem gedenken", "haben wir verloren", "verloren haben", "mein verstorbener", "meine verstorbene", "den kampf verloren", "vermissen dich", "nicht mehr unter uns", "im himmel", "vom himmel", "von uns gegangen", "zu frueh gegangen"],
  it: ["morte", "morto", "morta", "morire", "deceduto", "deceduta", "tumore", "cancro", "malattia", "ospedale", "chirurgia", "intervento", "incidente", "abuso", "suicidio", "omicidio", "guerra", "attacco", "elezioni", "elezione", "voto", "votare", "politica", "presidente", "governo", "protesta", "violenza", "tragedia", "terrorismo", "stupro", "bara", "funerale", "condoglianze", "lutto", "defunto", "defunta", "sepoltura", "commemorazione", "aborto spontaneo", "riposa in pace", "riposi in pace", "in memoria di", "abbiamo perso", "ho perso", "il mio defunto", "la mia defunta", "non c e piu", "ci manchi", "in cielo", "dal cielo", "ci ha lasciato", "ci ha lasciati", "e venuto a mancare", "e mancato", "e mancata"],
  pt: ["morte", "morto", "morta", "morrer", "faleceu", "falecimento", "câncer", "cancer", "doença", "hospital", "cirurgia", "acidente", "abuso", "suicídio", "assassinato", "guerra", "ataque", "eleição", "eleições", "voto", "votar", "política", "presidente", "governo", "protesto", "violência", "tragédia", "tumor", "terrorismo", "estupro", "caixão", "funeral", "pêsames", "luto", "falecido", "falecida", "enterro", "velório", "aborto", "descanse em paz", "descansa em paz", "em memória de", "nós perdemos", "perdemos o", "perdemos a", "perdi o", "perdi a", "meu falecido", "minha falecida", "perdi", "perdemos", "ela nos deixou", "ele nos deixou", "nos deixou", "sentimos sua falta", "sentimos a sua falta", "saudades", "no ceu", "do ceu", "partiu cedo demais"],
  sw: ["kifo", "kufa", "amefariki", "saratani", "ugonjwa", "hospitali", "upasuaji", "ajali", "unyanyasaji", "kujiua", "mauaji", "shambulio", "uchaguzi", "kura", "siasa", "rais", "serikali", "maandamano", "ghasia", "janga", "ugaidi", "jeneza", "mazishi", "rambirambi", "msiba", "marehemu", "mimba kuharibika", "pumzika kwa amani", "apumzike kwa amani", "tumempoteza", "tumepoteza", "innalillahi", "ametuacha", "alituacha", "yuko mbinguni", "mbinguni"],
  hi: ["मौत", "मृत्यु", "मरना", "मर", "कैंसर", "बीमारी", "अस्पताल", "सर्जरी", "दुर्घटना", "हादसा", "शोषण", "आत्महत्या", "हत्या", "युद्ध", "हमला", "चुनाव", "वोट", "राजनीति", "राष्ट्रपति", "सरकार", "विरोध", "हिंसा", "त्रासदी", "आतंकवाद", "बलात्कार", "ताबूत", "श्रद्धांजलि", "शोक", "शोकसभा", "स्वर्गवासी", "स्वर्गीय", "दिवंगत", "रेस्ट इन पीस", "इस दुनिया में नहीं रहे", "इस दुनिया में नहीं रहीं", "नहीं रहे", "नहीं रहीं", "अंतिम संस्कार", "आत्मा को शांति", "ओम शांति", "हमने खो दिया", "खो दिया", "आर आई पी", "हमारे बीच नहीं", "स्वर्ग में", "हमें छोड़कर", "हमें छोड़ गए", "हमें छोड़ गईं"],
  ar: ["موت", "مات", "ميت", "سرطان", "مرض", "مستشفى", "عملية", "حادث", "اساءة", "انتحار", "قتل", "جريمة", "حرب", "هجوم", "انتخابات", "انتخاب", "تصويت", "سياسة", "سياسي", "رئيس", "حكومة", "احتجاج", "مظاهرة", "عنف", "مأساة", "ارهاب", "اغتصاب", "تابوت", "جنازة", "عزاء", "مأتم", "دفن", "مرحوم", "مرحومة", "فقيد", "فقيدة", "رثاء", "فقدنا", "فقدت", "رحمه الله", "رحمها الله", "رحمة الله عليه", "انا لله وانا اليه راجعون", "الله يرحمه", "الله يرحمها", "في ذمة الله", "في ذكرى", "لم يعد معنا", "رحل عنا", "فارقنا", "فارقتنا", "في الجنة", "في السماء"],
};

export const SENSITIVE_EMOJI = "💀☠⚰🪦🎗🔪🔫💣⚔🕯";

/**
 * Negation, dislike and apology markers. When one of them stands within three words before a mood word, the draft is
 * never decorated automatically ("not happy", "never grateful", "sorry, I love you"); it can still get a chip.
 */
export const NEGATION_WORDS: Record<WordLanguage, readonly string[]> = {
  en: ["not", "no", "never", "dont", "don", "didn", "doesn", "isn", "wasn", "aren", "cant", "cannot", "couldn", "wont", "without", "nothing", "nobody", "hate", "miss", "goodbye", "sorry", "missing"],
  es: ["no", "nunca", "jamás", "ni", "sin", "nada", "nadie", "odio", "adiós", "perdón", "siento", "lamento", "extraño"],
  fr: ["ne", "pas", "non", "jamais", "sans", "rien", "personne", "hais", "adieu", "désolé", "désolée", "pardon", "manques", "manque"],
  de: ["nicht", "nie", "nein", "kein", "keine", "keinen", "nichts", "ohne", "hasse", "abschied", "entschuldigung", "leid", "vermisse"],
  it: ["non", "mai", "senza", "niente", "nessuno", "odio", "addio", "scusa", "scusami", "dispiace", "manchi"],
  pt: ["não", "nunca", "jamais", "sem", "nada", "ninguém", "odeio", "adeus", "desculpa", "desculpe", "sinto", "saudade", "saudades"],
  sw: ["sio", "hapana", "kamwe", "bila", "hakuna", "chuki", "kuaga", "samahani", "pole", "poleni"],
  hi: ["नहीं", "न", "कभी", "बिना", "कोई", "नफरत", "अलविदा", "माफ़", "माफ", "क्षमा"],
  ar: ["لا", "ليس", "لن", "لم", "بدون", "بلا", "ابدا", "كره", "وداعا", "اسف", "آسف", "عذرا"],
};

/**
 * Loss phrases that are NOT grief when what follows is clearly a thing ("we lost power", "lost my keys"). Every entry
 * must also be in SENSITIVE_WORDS (so it blocks by default). The check is in `hasSensitiveContent`: of the next three
 * words one must be in THING_WORDS, none of the next six may be in PERSON_WORDS (or a possessive), and the phrase
 * must not end the text. German (the verb comes last) and Spanish ("perdimos a" already names a person) keep the strict
 * block, as do Arabic, Hindi and Swahili, where this has not been checked with a native speaker.
 */
export const SOFT_LOSS_PHRASES: Partial<Record<WordLanguage, readonly string[]>> = {
  en: [
    "we lost", "we have lost", "we ve lost", "i lost", "i have lost", "i ve lost", "lost my", "lost our", "lost a",
    "lost her", "lost his", "lost their", "just lost", "recently lost",
  ],
  fr: ["nous avons perdu", "ai perdu", "on a perdu"],
  it: ["abbiamo perso", "ho perso"],
  pt: ["nós perdemos", "perdemos", "perdemos o", "perdemos a", "perdi", "perdi o", "perdi a"],
};

/** A bare loss verb (any language): only blocks when a person word follows within six words. */
export const BARE_LOSS_VERBS: readonly string[] = ["lost", "perdu", "perdue", "perso", "persa", "perdeu"];

/**
 * Nouns that make a loss phrase harmless. Words that also mean something else (key, round, partie, partida, luce,
 * partita, sono, race, bet ...) are left out on purpose; politics words are never here. Singular "key" is out ("a key
 * figure"), plural "keys" is in.
 */
export const THING_WORDS: readonly string[] = [
  // en
  "power", "electricity", "internet", "wifi", "signal", "connection", "game", "match", "keys", "phone", "luggage",
  "bag", "bags", "flight", "reservation", "deposit", "weight", "sleep", "wallet",
  // fr
  "courant", "électricité", "connexion", "clés", "téléphone", "bagages", "valise", "vol", "réservation", "poids", "sommeil", "portefeuille", "jeu",
  // it
  "corrente", "segnale", "connessione", "gara", "chiavi", "telefono", "bagaglio", "valigia", "volo", "prenotazione", "peso", "portafoglio",
  // pt
  "energia", "sinal", "conexão", "jogo", "chaves", "telefone", "bagagem", "mala", "voo", "carteira",
];

/** Words that turn a loss phrase back into grief however close a thing is to it (looked at over the next six words). */
export const PERSON_WORDS: readonly string[] = [
  // en
  "him", "her", "them", "baby", "child", "children", "kid", "kids", "son", "daughter", "mom", "mum", "mother", "dad", "father", "parents", "parent",
  "grandma", "grandpa", "grandmother", "grandfather", "grandson", "granddaughter", "nephew", "niece", "brother", "sister", "bro", "sis",
  "wife", "husband", "partner", "girlfriend", "boyfriend", "fiance", "friend", "friends", "uncle", "aunt", "cousin", "neighbour", "neighbor",
  "colleague", "coworker", "boss", "teacher", "mentor", "member", "player", "man", "woman", "guy", "lady", "family", "dog", "cat", "pet",
  "everything", "one", "someone", "people",
  // fr
  "lui", "elle", "eux", "bébé", "enfant", "enfants", "fils", "fille", "maman", "papa", "mère", "père", "mamie", "papi", "papy", "grand-mère", "grand-père",
  "frère", "sœur", "femme", "mari", "ami", "amie", "amis", "pote", "oncle", "tante", "cousine", "voisin", "voisine", "collègue", "famille", "chien", "chat", "homme",
  // it
  "lei", "loro", "bambino", "bambina", "figlio", "figlia", "mamma", "papà", "madre", "padre", "genitori", "nonno", "nonna", "fratello", "sorella",
  "moglie", "marito", "amico", "amica", "amici", "zio", "zia", "cugino", "cugina", "vicino", "vicina", "collega", "famiglia", "cane", "gatto", "uomo", "donna",
  // pt
  "ele", "ela", "eles", "bebê", "criança", "filho", "filha", "mãe", "pai", "pais", "vovô", "vovó", "avô", "avó", "irmão", "irmã", "esposa",
  "amigo", "amiga", "amigos", "tio", "tia", "primo", "prima", "vizinho", "vizinha", "colega", "família", "cachorro", "homem", "mulher",
];

/**
 * "Wir haben ... verloren": a start word group, one to three words, an end word. Matched on the normalised word
 * stream; a hit blocks like any other sensitive phrase (German puts the verb last, so a plain phrase cannot).
 */
export const SENSITIVE_GAPS: readonly (readonly [string, string])[] = [["wir haben", "verloren"]];

/**
 * Wistful phrases: when one appears anywhere in the text a happy-occasion post is never decorated automatically
 * (a chip is still offered), because "Happy birthday, I miss you" is not a plain celebration.
 */
export const WISTFUL_PHRASES: readonly string[] = [
  "miss you", "missing you", "miss him", "miss her", "miss them", "we miss", "i miss",
  "echo de menos", "te extraño", "te extrano", "extraño a", "extrano a",
  "tu me manques", "vous nous manquez", "ti manco", "mi manchi", "vermisse dich", "sinto sua falta", "sinto a sua falta",
];
