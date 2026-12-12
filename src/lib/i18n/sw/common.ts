// Standard Swahili (Kiswahili sanifu), friendly "wewe" register. Product names (YuKon3t, Circles, Collab Boards, Muse,
// Story) stay as they are. Terms: akaunti (account), ujumbe (message), arifa (notification), wasifu (profile),
// chapisho (post), mwasiliani / wasiliani (a person someone is connected with; a request is "ombi la kuwasiliana"),
// maoni (comment), jibu (reply), "matangazo ya moja kwa moja" (live stream). Under /messages the people someone is
// connected with are "wasiliani", because "muunganisho" already means the network connection. A screen is referred
// to by the label the nav gives it ("Gundua", "Mipangilio"). Where a string has a count, the number is written
// after the noun ("maoni 3"), so one wording reads correctly for any number.

export const captchaFailed =
  "Ukaguzi wa usalama haukukamilika. Gusa tena «Thibitisha kuwa wewe ni binadamu» na usubiri umalizike kabla ya kuendelea. Kwa muunganisho wa polepole inaweza kuchukua hadi dakika moja.";
export const captchaUnavailable =
  "Huduma yetu ya ukaguzi wa usalama haipatikani kwa sasa, kwa hiyo hatuwezi kuendelea. Hili si tatizo la simu yako wala la muunganisho wako: jaribu tena baada ya dakika chache.";
export const phoneInvalid = "Nambari hiyo si sahihi kwa nchi iliyochaguliwa. Angalia nchi na tarakimu.";
export const emailPlaceholder = "wewe@mfano.com";

export const serverUnreachable = "Hatukuweza kufikia seva. Angalia muunganisho wako kisha ujaribu tena.";
export const newVersionAvailable = "Toleo jipya la programu linapatikana. Onyesha upya ukurasa ili uendelee.";
// Also under messages.controls: the screens under /messages render these two controls as well.
export const passwordInput = { show: "Onyesha nenosiri", hide: "Ficha nenosiri" };
export const multiSelect = {
  placeholder: "Tafuta na uchague...",
  noMatches: "Hakuna kinacholingana",
  remove: "Ondoa {label}",
  selected: "{count}/{max} vimechaguliwa",
};

// Why a Story, Muse, Collab, share-in or upload failed, by the code posting-outcome.ts / upload-errors.ts give it. Each
// composer spreads this into its own errors map (its own words for too_large, moderation... win). `network` is ONLY a
// true failure to reach the server; a timeout, a storage refusal, a stalled upload and an offline device each have their
// own sentence.
export const postingErrors = {
  network: serverUnreachable,
  stale_deployment: newVersionAvailable,
  timeout: "Ilichukua muda mrefu sana na ikasimamishwa. Jaribu tena.",
  server_error: "Kuna hitilafu upande wetu. Jaribu tena baada ya muda mfupi. Ikiwa tayari ilichapishwa, haitachapishwa mara mbili.",
  unauthorized: "Umetoka kwenye akaunti. Ingia tena kisha ujaribu tena.",
  forbidden: "Ombi hili lilizuiwa kwa usalama na halikutumwa. Pakia upya programu kisha ujaribu tena. Ikiendelea, wasiliana na msaada.",
  offline: "Hujaunganishwa kwenye intaneti. Unganisha tena kisha ujaribu tena.",
  upload_timeout: "Upakiaji ulikwama na ukasimamishwa. Jaribu tena, ikiwezekana kwa muunganisho thabiti zaidi.",
  storage_unavailable: "Hifadhi yetu ya faili haikujibu. Jaribu tena baada ya muda mfupi.",
  storage_rejected: "Upakiaji ulikataliwa, kwa hiyo faili haikupita. Ichague tena kisha ujaribu tena.",
  presign_failed: "Imeshindwa kuanza upakiaji. Jaribu tena baada ya muda mfupi.",
  file_unreadable: "Picha au video hii haiwezi kusomwa tena kwenye kifaa hiki. Ichague tena.",
  rate_limited: "Unafanya hivyo haraka sana. Subiri kidogo kisha ujaribu tena.",
};

// Quiet status lines while a post is retried by itself (not errors).
export const postingRetrying = "Tatizo la muunganisho. Inajaribu tena…";
export const postingWaiting = "Mambo mengi kwa wakati mmoja. Inasubiri kidogo kisha inajaribu tena…";
