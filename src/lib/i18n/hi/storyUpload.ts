import type { storyUploadEn } from "@/lib/i18n/en/storyUpload";
import { postingRetrying, postingWaiting } from "@/lib/i18n/hi/common";

export const storyUpload: typeof storyUploadEn = {
  retrying: postingRetrying,
  waiting: postingWaiting,
  frameFailed:
    "यह वीडियो इस डिवाइस पर तैयार नहीं हो सका, इसलिए अभी पोस्ट नहीं किया जा सकता। फिर कोशिश करने के लिए टैप करें, या उसे फ़ोटो या फ़ाइलें में सेव करके वहाँ से चुनें।",
  imageUnreadable: "यह फ़ोटो इस डिवाइस पर खोली नहीं जा सकी। स्क्रीनशॉट या उसकी JPEG या PNG कॉपी आज़माएँ।",
  unsupportedFile: "यह फ़ाइल ऐसी फ़ोटो या वीडियो नहीं है जिसे हम पोस्ट कर सकें। JPEG, PNG, WebP या HEIC फ़ोटो, या MP4 या MOV वीडियो इस्तेमाल करें।",
  fileReadFailed: "यह फ़ाइल पढ़ी नहीं जा सकी। उसे दोबारा चुनें।",
  failedItem: "यह अपलोड नहीं हो सका: {message}",
  addAnother: "एक और जोड़ें",
  slidesLabel: "शेयर करने के लिए टेक्स्ट स्टोरी",
  editSlide: "स्टोरी {index} बदलें",
  removeSlide: "स्टोरी {index} हटाएँ",
  slidesHint: "हर एक अलग स्टोरी के रूप में, इसी क्रम में शेयर होती है।",
  slidesFull: "आप एक बार में ज़्यादा से ज़्यादा {max} टेक्स्ट स्टोरी जोड़ सकते हैं।",
  shareTexts: "one: # स्टोरी शेयर करें | other: # स्टोरी शेयर करें",
  postingOf: "{total} में से {current} पोस्ट हो रही है…",
  textPartial: "{total} में से {posted} शेयर हुईं। बाकी यहीं हैं: {reason}",
};
