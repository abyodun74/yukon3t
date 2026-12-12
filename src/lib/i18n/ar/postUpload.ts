import type { postUploadEn } from "@/lib/i18n/en/postUpload";
import { postingErrors } from "@/lib/i18n/ar/common";

export const postUpload: typeof postUploadEn = {
  // Upload failure codes with a sentence of their own (offline, upload_timeout, storage_*, presign_failed...).
  errors: postingErrors,
  retry: "إعادة المحاولة",
  retrying: "جارٍ إعادة المحاولة...",
  restored: "لم يتم إرسال منشورك. أُعيد إلى المحرر.",
  repick: "لم يعد من الممكن قراءة هذه الصورة أو هذا الفيديو على هذا الجهاز. اختره مرة أخرى، ثم اضغط نشر.",
  timeout: "استغرق النشر وقتًا طويلًا فتم إيقافه. منشورك ما زال هنا. اضغط إعادة المحاولة.",
  network: "تعذّر الوصول إلى الخادم، لذا لم يتم إرسال منشورك. ما زال هنا. تحقق من اتصالك واضغط إعادة المحاولة.",
  uploadFailed: "لم يكتمل رفع الصورة أو الفيديو. منشورك ما زال هنا. اضغط إعادة المحاولة.",
  serverError: "حدث خطأ من جهتنا. منشورك ما زال هنا. اضغط إعادة المحاولة. إذا كان قد نُشر بالفعل، فلن يُنشر مرتين.",
  somethingWrong: "حدث خطأ أثناء النشر. منشورك ما زال هنا. اضغط إعادة المحاولة.",
  rateLimitedRetry: "محاولات كثيرة خلال وقت قصير. انتظر دقيقة، ثم اضغط إعادة المحاولة.",
  unauthorized: "تم تسجيل خروجك. سجّل الدخول مرة أخرى، ثم انشر.",
};
