// Modern Standard Arabic, addressed to the reader in the masculine singular (the generic form Arabic interfaces use);
// buttons are verbal nouns ("تسجيل الدخول", "إنشاء حساب"). Product names (YuKon3t, Circles, Collab Boards, Apple) stay in
// Latin script. Digits are Western (0-9), the way codes and dates are typed. Ranges are written "من 3 إلى 20", never
// with a dash, which reorders in right-to-left text. A username can only hold A-Z, 0-9 and "_", so where English says
// "letters" this says "أحرف إنجليزية". Counted nouns agree with the numbers the app actually fills in (8 أحرف, 72
// حرفًا, 16 عامًا): recheck them if MIN_AGE or the length limits in validations.ts change. The screens that show this
// set dir="rtl" (localeDirection in locales.ts); every sentence here is written to read correctly under it.
// Under /messages: a chat is "محادثة", the people someone is connected with are "جهات الاتصال" and the request is "طلب
// تواصل", a PIN is "رمز PIN", view once is "العرض لمرة واحدة" and end-to-end encryption is "التشفير التام بين الطرفين".
// A sentence built around {name} never puts a verb on the name (its gender isn't known): "طلب من {name}", not "يريد
// {name}". Plural entries carry all six Arabic forms; the passphrase minimum ({min}, 12) is written "12 حرفًا".
// Notifications follow the same rule ("إعجاب من {name} بمنشورك"). A story is "قصة", a post "منشور", a live stream
// "بث مباشر", a Muse "مقطع Muse"; a Latin product name never takes an attached particle ("وكذلك Circles").

export const captchaFailed =
  "لم يكتمل التحقق الأمني. اضغط على «تحقّق من أنك إنسان» مرة أخرى وانتظر حتى يكتمل قبل المتابعة. قد يستغرق ذلك ما يصل إلى دقيقة على الاتصال البطيء.";
export const captchaUnavailable =
  "خدمة التحقق الأمني لدينا لا تستجيب الآن، لذلك لا يمكننا المتابعة. المشكلة ليست في هاتفك أو اتصالك، يُرجى المحاولة مرة أخرى بعد بضع دقائق.";
export const phoneInvalid = "هذا الرقم غير صالح للدولة المحددة. تحقق من الدولة ومن الأرقام.";
export const emailPlaceholder = "name@example.com";
export const underage = "يجب ألا يقل عمرك عن {age} عامًا لاستخدام YuKon3t.";

export const serverUnreachable = "تعذّر الاتصال بالخادم. تحقق من اتصالك ثم حاول مرة أخرى.";
export const newVersionAvailable = "يتوفر إصدار جديد من التطبيق. حدّث الصفحة للمتابعة.";
// Also under messages.controls: the screens under /messages render these two controls as well.
export const passwordInput = { show: "إظهار كلمة المرور", hide: "إخفاء كلمة المرور" };
export const multiSelect = {
  placeholder: "ابحث واختر...",
  noMatches: "لا توجد نتائج",
  remove: "إزالة {label}",
  selected: "تم اختيار {count} من {max}",
};

// Why a Story, Muse, Collab, share-in or upload failed, by the code posting-outcome.ts / upload-errors.ts give it. Each
// composer spreads this into its own errors map (its own words for too_large, moderation... win). `network` is ONLY a
// true failure to reach the server; a timeout, a storage refusal, a stalled upload and an offline device each have their
// own sentence.
export const postingErrors = {
  network: serverUnreachable,
  stale_deployment: newVersionAvailable,
  timeout: "استغرق الأمر وقتًا طويلًا وتوقّف. حاول مرة أخرى.",
  server_error: "حدث خطأ من جانبنا. حاول مرة أخرى بعد قليل. إذا كان قد نُشر بالفعل فلن يُنشر مرتين.",
  unauthorized: "تم تسجيل خروجك. سجّل الدخول مرة أخرى ثم حاول من جديد.",
  forbidden: "تم حظر هذا الطلب لأسباب أمنية ولم يُرسل. أعد تحميل التطبيق وحاول مرة أخرى. وإذا استمرت المشكلة فتواصل مع الدعم.",
  offline: "أنت غير متصل بالإنترنت. أعد الاتصال ثم حاول مرة أخرى.",
  upload_timeout: "تعثّر الرفع وتوقّف. حاول مرة أخرى، ويُفضَّل باتصال أكثر استقرارًا.",
  storage_unavailable: "لم يستجب تخزين الملفات لدينا. حاول مرة أخرى بعد قليل.",
  storage_rejected: "رُفض الرفع، لذا لم يمرّ الملف. اختره مرة أخرى وأعد المحاولة.",
  presign_failed: "تعذّر بدء الرفع. حاول مرة أخرى بعد قليل.",
  file_unreadable: "لم يعد بالإمكان قراءة هذه الصورة أو الفيديو على هذا الجهاز. اخترها مرة أخرى.",
  rate_limited: "أنت تفعل ذلك بسرعة كبيرة. انتظر قليلًا ثم حاول مرة أخرى.",
};

// Quiet status lines while a post is retried by itself (not errors).
export const postingRetrying = "هناك مشكلة في الاتصال. جارٍ إعادة المحاولة…";
export const postingWaiting = "عدد كبير من الطلبات دفعة واحدة. ننتظر لحظة ثم نعيد المحاولة…";
