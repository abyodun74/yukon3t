// Natural modern Hindi (Devanagari), polite "आप" register. Product names (YuKon3t, Circles, Collab Boards, Muse) stay in Latin.
// Under /messages the people someone is connected with are "कॉन्टैक्ट" (a request is a "कॉन्टैक्ट रिक्वेस्ट"),
// because "कनेक्शन" already means the network connection. A story is "स्टोरी", a post "पोस्ट", a live
// stream "लाइव स्ट्रीम". A screen is referred to by the label the nav gives it ("डिस्कवर", "सेटिंग्स"), even
// while the screen itself is still English. A state of the reader is worded without a gendered form.

export const captchaFailed =
  "सुरक्षा जाँच पूरी नहीं हुई। «खुद को इंसान साबित करें» पर फिर से टैप करें और आगे बढ़ने से पहले उसके पूरा होने का इंतज़ार करें। धीमे कनेक्शन पर इसमें एक मिनट तक लग सकता है।";
export const captchaUnavailable =
  "हमारी सुरक्षा जाँच सेवा अभी जवाब नहीं दे रही, इसलिए हम आगे नहीं बढ़ सकते। यह आपके फ़ोन या कनेक्शन की समस्या नहीं है। कृपया कुछ मिनट बाद फिर कोशिश करें।";
export const phoneInvalid = "यह नंबर चुने गए देश के लिए मान्य नहीं है। देश और अंक जाँच लें।";
export const emailPlaceholder = "aap@udaharan.com";

export const serverUnreachable = "सर्वर से कनेक्ट नहीं हो सका। अपना कनेक्शन जाँचें और फिर कोशिश करें।";
export const newVersionAvailable = "ऐप का नया वर्ज़न उपलब्ध है। आगे बढ़ने के लिए पेज रीफ़्रेश करें।";
// Also under messages.controls: the screens under /messages render these two controls as well.
export const passwordInput = { show: "पासवर्ड दिखाएँ", hide: "पासवर्ड छिपाएँ" };
export const multiSelect = {
  placeholder: "खोजें और चुनें...",
  noMatches: "कोई नतीजा नहीं",
  remove: "{label} हटाएँ",
  selected: "{count}/{max} चुने गए",
};

// Why a Story, Muse, Collab, share-in or upload failed, by the code posting-outcome.ts / upload-errors.ts give it. Each
// composer spreads this into its own errors map (its own words for too_large, moderation... win). `network` is ONLY a
// true failure to reach the server; a timeout, a storage refusal, a stalled upload and an offline device each have their
// own sentence.
export const postingErrors = {
  network: serverUnreachable,
  stale_deployment: newVersionAvailable,
  timeout: "इसमें बहुत समय लगा और इसे रोक दिया गया। फिर कोशिश करें।",
  server_error: "हमारी ओर से कुछ गड़बड़ हो गई। थोड़ी देर में फिर कोशिश करें। अगर यह पहले ही पोस्ट हो चुका है, तो दोबारा पोस्ट नहीं होगा।",
  unauthorized: "आप साइन आउट हो गए हैं। फिर से साइन इन करें और दोबारा कोशिश करें।",
  forbidden: "यह अनुरोध सुरक्षा कारणों से रोक दिया गया और भेजा नहीं गया। ऐप को फिर से लोड करें और दोबारा कोशिश करें। अगर यह बार-बार हो, तो सपोर्ट से संपर्क करें।",
  offline: "आप ऑफ़लाइन हैं। फिर से कनेक्ट करें और दोबारा कोशिश करें।",
  upload_timeout: "अपलोड अटक गया और रोक दिया गया। फिर कोशिश करें, बेहतर होगा कि ज़्यादा स्थिर कनेक्शन पर।",
  storage_unavailable: "हमारी फ़ाइल स्टोरेज ने जवाब नहीं दिया। थोड़ी देर में फिर कोशिश करें।",
  storage_rejected: "अपलोड अस्वीकार कर दिया गया, इसलिए फ़ाइल नहीं पहुँची। उसे दोबारा चुनें और फिर कोशिश करें।",
  presign_failed: "अपलोड शुरू नहीं हो सका। थोड़ी देर में फिर कोशिश करें।",
  file_unreadable: "यह फ़ोटो या वीडियो अब इस डिवाइस पर पढ़ा नहीं जा सकता। इसे दोबारा चुनें।",
  rate_limited: "आप यह बहुत तेज़ी से कर रहे हैं। थोड़ा रुकें और फिर कोशिश करें।",
};

// Quiet status lines while a post is retried by itself (not errors).
export const postingRetrying = "कनेक्शन में दिक्कत है। फिर कोशिश की जा रही है…";
export const postingWaiting = "एक साथ बहुत कुछ हो रहा है। थोड़ा रुककर फिर कोशिश की जाएगी…";
