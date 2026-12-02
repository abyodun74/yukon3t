import type { LedgerText } from "@/lib/circle-quest/lighthouse-ledger";

// Standard Swahili, "wewe" (as src/lib/i18n/sw). Colours are worded "mafuta ya rangi {colour}" and windows "dirisha la
// {window}", so no word has to agree with a noun class. Counts follow the noun ("hatua 3"). SERVER-ONLY, see en.ts.
export const ledgerSw: LedgerText = {
  title: "Daftari la Mnara wa Taa",
  levels: [
    {
      title: "Herufi nyekundu",
      story:
        "Mlinzi mzee wa mnara wa taa aliacha daftari lililojaa siri. Ukurasa wake wa kwanza unaficha neno moja, lililoandikwa kwa herufi tano nyekundu kwa siri ya mlinzi mwenyewe. Unganisha vipande vya vidokezo vya Circle yako, fumbua neno hilo kisha liandike.",
    },
    {
      title: "Taa nne za mkono",
      story:
        "Ukurasa wa pili unachora chumba cha taa. Kina madirisha manne yanayoelekea kaskazini, mashariki, kusini na magharibi; kwa mwelekeo wa saa yanafuatana kwa mpangilio huo, na baada ya magharibi inarudi kaskazini. Kila dirisha lina taa moja, zenye namba 1 hadi 4, na kila taa inachoma mafuta ya rangi tofauti: nyekundu, kijani, buluu au nyeupe. Jibu ni namba za taa za madirisha ya kaskazini, mashariki, kusini na magharibi, kwa mpangilio huo (tarakimu nne).",
    },
    {
      title: "Sakafu ya vigae",
      story:
        "Ukurasa wa tatu unachora sakafu ya chumba cha taa: vigae tisa vya mraba katika safu tatu za mlalo na safu tatu za wima, kila kimoja na namba tofauti. Safu za mlalo zinahesabiwa kuanzia juu na za wima kuanzia kushoto.",
    },
    {
      title: "Matembezi ya mlinzi",
      story:
        "Ukurasa wa nne ni ramani ya kisiwa, gridi ya visanduku yenye mnara karibu na kona moja. Maandishi ya mlinzi yanafuatilia matembezi aliyofanya kutoka mnarani usiku mmoja wa dhoruba. Mahali fulani njiani alizika sanduku.",
    },
    {
      title: "Ukurasa wa mwisho",
      story:
        "Ukurasa wa mwisho unaweka gridi ya herufi juu ya ramani ya kisiwa na unaficha neno moja la mwisho. Utahitaji kila jibu ambalo Circle yako imepata hadi sasa.",
    },
  ],
  lines: {
    l1Cipher: "Kwenye ukurasa wa kwanza wa daftari, herufi tano zimeandikwa kwa wino mwekundu: {letters}.",
    l1Key: "Neno la ufunguo la mlinzi limechongwa kwenye shaba ya taa: {key}.",
    l1Method:
      "Mbinu ya mlinzi: andika neno la ufunguo chini ya neno la siri, ukilirudia kadiri inavyohitajika. Sogeza kila herufi ya neno la siri mbele katika alfabeti ya A hadi Z kwa nafasi sawa na nafasi ya herufi ya ufunguo iliyo chini yake (A = 1, B = 2 … Z = 26); baada ya Z unarudi A. Unachopata ndicho alichoandika kwa rangi nyekundu.",
    l1Example: "Kwa mfano, juu ya herufi ya ufunguo {key}, herufi {plain} inakuwa {cipher}.",
    l2ClockwiseAfter: "Kwa mwelekeo wa saa, dirisha linalofuata dirisha la taa {a} lina taa {b}.",
    l2LanternColour: "Taa {n} inachoma mafuta ya rangi {colour}.",
    l2ColourHigher: "Taa inayochoma mafuta ya rangi {colour1} ina namba kubwa kuliko ile inayochoma mafuta ya rangi {colour2}.",
    l2Opposite: "Taa {a} na {b} zinaelekea pande zinazopingana.",
    l2NotWindow: "Taa {n} haiko kwenye dirisha la {window}.",
    l2ColourOpposite:
      "Taa zinazochoma mafuta ya rangi {colour1} na mafuta ya rangi {colour2} zinaelekea pande zinazopingana.",
    l2SumWindows: "Namba za taa za dirisha la {window1} na dirisha la {window2} zikijumlishwa ni {total}.",
    l2ColourWindow: "Taa inayochoma mafuta ya rangi {colour} imetundikwa kwenye dirisha la {window}.",
    l3Tile: "Kigae kilicho katika safu ya mlalo {row}, safu ya wima {column} kina namba {number}.",
    l3Rule:
      "Mlinzi alipanga vigae ili kila safu ya mlalo, kila safu ya wima na milalo yote miwili ya kona hadi kona ziwe na jumla ileile.",
    l3Question: "Jibu ni namba iliyo kwenye kigae cha safu ya mlalo {row}, safu ya wima {column}.",
    l3Hint:
      "Dokezo pembeni: kwenye sakafu kama hii, kigae cha katikati daima kina theluthi moja ya jumla ya kila safu ya mlalo.",
    l4Start: "Mlinzi aliondoka mnarani kwenye kisanduku {cell}, akielekea mwelekeo wa nyuzi {bearing}°.",
    l4Straight: "Alitembea moja kwa moja mbele visanduku {steps}.",
    l4TurnRight: "Aligeuka nyuzi {degrees}° kulia kwake, kisha akatembea visanduku {steps}.",
    l4TurnLeft: "Aligeuka nyuzi {degrees}° kushoto kwake, kisha akatembea visanduku {steps}.",
    l4Continued: "Nusu ya pili ya matembezi, ikiendelea kutoka pale nusu ya kwanza ilipoishia:",
    l4Grid:
      "Safu za wima za ramani zina herufi A hadi H kutoka magharibi kwenda mashariki, na safu za mlalo zina namba 1 hadi 8 kutoka kusini kwenda kaskazini.",
    l4Bearings:
      "Mielekeo inapimwa kwa mwelekeo wa saa kuanzia kaskazini: 0° ni kaskazini, 90° mashariki, 180° kusini na 270° magharibi. Ukielekea 45°, 135°, 225° au 315°, kila hatua inakusogeza kisanduku kimoja kwa mshazari (safu moja ya wima na moja ya mlalo kwa pamoja). Kila mgeuko unafanyika papo hapo kabla ya kutembea.",
    l4Question:
      "Alizika sanduku kwenye kisanduku pekee ambacho matembezi yake yalikanyaga mara mbili (kisanduku cha mnara kinahesabiwa). Jibu ni kisanduku hicho, herufi ya safu ya wima kisha namba ya safu ya mlalo, kikiandikwa kama {example}.",
    l5TopHalf: "Nusu ya juu ya ukurasa wa mwisho (safu za wima A hadi H, kutoka kushoto kwenda kulia):",
    l5BottomHalf: "Nusu ya chini ya ukurasa wa mwisho (safu za wima A hadi H, kutoka kushoto kwenda kulia):",
    l5Row: "Safu ya mlalo {row}: {letters}",
    l5Start:
      "Anza kwenye kisanduku ambapo sanduku lilizikwa (jibu la kiwango cha 4). Gridi ya herufi inatumia visanduku vilevile vya ramani ya kisiwa.",
    l5Moves:
      "Tumia jibu la kiwango cha 2 kama misogeo minne, tarakimu moja kwa kila msogeo: sogea visanduku hivyo kuelekea kaskazini, kisha mashariki, kisha kusini, kisha magharibi. Kisha sogea kuelekea kaskazini visanduku vingi kama jibu la kiwango cha 3. Msogeo ukitoka nje ya ukingo wa ramani, endelea kutoka ukingo wa upande wa pili.",
    l5Read: "Andika, kwa mpangilio, herufi iliyo kwenye kisanduku ambapo kila mmoja wa misogeo mitano unaishia.",
    l5Decode:
      "Fumbua siri ya mlinzi ya kiwango cha 1, ukitumia jibu la kiwango cha 1 kama neno la ufunguo: rudisha kila herufi nyuma katika alfabeti ya A hadi Z kwa nafasi sawa na nafasi ya herufi yake ya ufunguo (A = 1, B = 2 … Z = 26); kabla ya A unarudi Z. Herufi tano utakazopata ndizo jibu la mwisho.",
  },
  vocab: {
    north: "kaskazini",
    east: "mashariki",
    south: "kusini",
    west: "magharibi",
    red: "nyekundu",
    green: "kijani",
    blue: "buluu",
    white: "nyeupe",
  },
};
