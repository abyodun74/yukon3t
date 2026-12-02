import type { circleQuestEn } from "@/lib/i18n/en/circleQuest";

// Maendeleo ni ya pamoja: hakuna alama, nafasi wala mashindano.
export const circleQuest: typeof circleQuestEn = {
  heading: "Safari ya Mafumbo",
  intro: "Mfululizo wa mafumbo ambayo Circle hii inatatua pamoja, kwa siku kadhaa. Kila mwanachama ana kidokezo tofauti.",
  howTo: {
    heading: "Jinsi ya kucheza pamoja",
    clues: "Kila kiwango kina vipande vitatu vya kidokezo, na wewe unaona kimoja tu. Wanachama wengine wa Circle hii wanaona vingine.",
    share: "Chapisha kipande chako katika mojawapo ya chaneli za Circle na uombe vile viwili vingine. Hakuna anayeweza kutatua kiwango peke yake.",
    answer: "Mtu yeyote anaweza kuandika jibu. Likiwa sahihi, kiwango kinachofuata kinafunguka kwa Circle nzima.",
    pace: "Hakuna saa wala haraka: chukueni muda wenu na mlitatue pamoja.",
    dismiss: "Nimeelewa",
    show: "Jinsi ya kucheza",
  },
  levelsCount: "one: kiwango # | other: viwango #",
  start: "Anza safari",
  starting: "Inaanza…",
  startNote: "Mtu yeyote katika Circle anaweza kuianza. Maendeleo ni ya pamoja: kiwango kikitatuliwa, kimetatuliwa kwa wote.",
  needsMembers:
    "one: Safari inahitaji angalau wanachama 3 katika Circle hii. Kwa sasa ina mwanachama #. | other: Safari inahitaji angalau wanachama 3 katika Circle hii. Kwa sasa ina wanachama #.",
  paused:
    "Imesitishwa: safari inahitaji angalau wanachama 3 katika Circle hii. Maendeleo ya Circle yako yanahifadhiwa, na safari itaendelea mara watakapokuwa 3 tena.",
  level: "Kiwango {level} kati ya {count}",
  yourShard: "Kidokezo chako: kipande {number} kati ya 3",
  shardNote: "Wanachama wengine wawili wa Circle hii wanaona vipande vingine. Shiriki chako katika chaneli na uombe vyao.",
  answerLabel: "Jibu la Circle yako",
  answerHint: "Herufi na tarakimu pekee ndizo zinahesabiwa: herufi kubwa, alama juu ya herufi na nafasi hazijalishi.",
  submit: "Kagua jibu",
  checking: "Inakagua…",
  wrong: "Bado. Linganisheni vidokezo katika Circle yako na mjaribu tena.",
  solved: "Mmetatua pamoja! Kiwango kinachofuata kimefunguka.",
  completed: "Mmetatua pamoja! Circle yako imemaliza safari.",
  complete: "Safari imekamilika: kila kiwango kimetatuliwa pamoja.",
  solvedHeading: "Vilivyotatuliwa pamoja hadi sasa",
  solvedAnswer: "Jibu: {answer}",
  errors: {
    invalid: "Andika jibu kwanza (herufi na tarakimu).",
    unavailable: "Wanachama wa Circle hii pekee ndio wanaweza kucheza safari yake.",
    rate_limited: "Hayo ni majaribio mengi kwa sasa. Jadilini katika Circle yako kisha mjaribu tena baadaye kidogo.",
    not_enough_members: "Safari inahitaji angalau wanachama 3 katika Circle hii.",
    paused: "Safari imesitishwa hadi Circle hii iwe tena na angalau wanachama 3.",
    not_started: "Safari bado haijaanza.",
    stale: "Circle yako imeshasonga mbele. Hivi ndivyo mambo yalivyo sasa.",
    other: "Kuna hitilafu. Jaribu tena.",
  },
};
