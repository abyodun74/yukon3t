import type { Metadata } from "next";
import { absoluteUrl } from "@/lib/seo";
import Link from "next/link";
import { headers } from "next/headers";
import { signIn } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/client-ip";
import { redirect } from "next/navigation";
import { loginWithPassword } from "@/app/actions/password-auth";
import { PasswordSignInForm } from "@/components/password-sign-in-form";
import { SubmitButton } from "@/components/submit-button";
import { TurnstileWidget } from "@/components/turnstile-widget";
import { passesBotGate } from "@/lib/bot-gate";
import { captchaErrorCode } from "@/lib/turnstile-shared";
import { isAppleSignInConfigured } from "@/lib/apple-client-secret";
import { AppleSignInButton } from "@/components/apple-sign-in-button";
import { isIosUserAgent } from "@/lib/ios-app";
import { getDictionary, getLocale } from "@/lib/i18n/server";
import { safeReturnPath, withReturnPath } from "@/lib/return-path";
import { rememberReturnPath } from "@/lib/return-path-server";

const title = "Sign In to YuKon3t";
const description =
  "Log in to YuKon3t to catch up on your Circles, messages, and Collab Boards. Don't have an account? Sign up free in seconds.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  // The one address search engines should index, whatever query string a link added (src/lib/seo.ts).
  alternates: { canonical: absoluteUrl("/sign-in") },
  openGraph: {
    type: "website",
    url: "/sign-in",
    siteName: "YuKon3t",
    title,
    description,
    images: [{ url: "/icons/icon-512.png", width: 512, height: 512 }],
  },
  twitter: {
    card: "summary",
    title,
    description,
    images: ["/icons/icon-512.png"],
  },
};

async function sendMagicLink(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const next = formData.get("next");
  if (!email || !email.includes("@")) {
    redirect(withReturnPath("/sign-in?error=invalid", next));
  }

  const ip = await getClientIp();
  // Each magic-link request is a real outbound email, so this is the form
  // most worth gating — a script rotating addresses would otherwise use it
  // to email-bomb strangers and burn the sender's reputation. Its own error
  // code so the message lands in this form's box, not the password one.
  const botCheck = await passesBotGate(formData, ip, "sendMagicLink");
  if (!botCheck.ok) {
    redirect(withReturnPath(`/sign-in?error=magic_${captchaErrorCode(botCheck.reason)}`, next));
  }
  const allowed = await checkRateLimit("signIn", `signin:${ip}:${email}`);
  if (!allowed) {
    redirect(withReturnPath("/sign-in?error=rate_limited", next));
  }

  // The return path (src/lib/return-path.ts) goes both into the signed cookie (same browser, and a device check on the
  // way) and into the emailed link's own callback address (the link opened in another browser), and
  // /sign-in/continue takes it after the link signs in. Without one it lands on Home, as before.
  await rememberReturnPath(next);
  await signIn("resend", { email, redirectTo: withReturnPath("/sign-in/continue", next) });
}

// The actions only ever redirect back with an error code; the sentence for it comes from the request's dictionary.
function passwordErrorMessage(error: string | undefined, t: Awaited<ReturnType<typeof getDictionary>>) {
  switch (error) {
    case "invalid_credentials":
      return t.signIn.errors.invalid_credentials;
    case "rate_limited":
      return t.signIn.errors.rate_limited;
    case "captcha":
      return t.common.captchaFailed;
    case "captcha_unavailable":
      return t.common.captchaUnavailable;
    default:
      return null;
  }
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; reset?: string; notice?: string; next?: string }>;
}) {
  const { error, reset, notice, next: rawNext } = await searchParams;
  // Where the visitor was going (the page guard in src/lib/page-guards.ts adds it): carried by every form here, validated again by
  // each action (src/lib/return-path.ts).
  const next = safeReturnPath(rawNext);
  const locale = await getLocale();
  const t = await getDictionary();
  const passwordError = passwordErrorMessage(error, t);
  const userAgent = (await headers()).get("user-agent");
  const turnstile = { locale, strings: t.shared.turnstile };
  const offlineMessage = t.shared.submitButton.offline;

  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 py-16">
      <h1 className="font-display text-3xl font-semibold">{t.signIn.title}</h1>

      {isAppleSignInConfigured() && isIosUserAgent(userAgent) && (
        <AppleSignInButton captchaError={error} next={next} />
      )}

      <div className="mt-6 w-full rounded-xl border border-line bg-surface p-5 shadow-[var(--shadow-sm)]">
        <h2 className="text-sm font-semibold">{t.signIn.passwordHeading}</h2>

        {reset && !passwordError && (
          <p role="status" className="mt-3 rounded-lg bg-success/10 px-4 py-2 text-sm text-success">
            {t.signIn.resetDone}
          </p>
        )}
        {notice === "reset_required" && !passwordError && (
          <p role="status" className="mt-3 rounded-lg bg-accent-soft px-4 py-2 text-sm">
            {t.signIn.resetRequired}
          </p>
        )}
        {passwordError && (
          <div role="alert" className="mt-3 rounded-lg bg-danger/10 px-4 py-2 text-sm text-danger">
            {passwordError}
            {/* Shown for every wrong answer, whether or not the account exists or has a password, so it says nothing
                about the account: it points people who never set one (email link, Google, Apple) at the two ways in. */}
            {error === "invalid_credentials" && (
              <p className="mt-1 text-xs text-foreground-soft">{t.signIn.noPasswordHint}</p>
            )}
          </div>
        )}

        <PasswordSignInForm
          action={loginWithPassword}
          error={passwordError ? (error ?? null) : null}
          locale={locale}
          t={{
            identifier: t.signIn.identifier,
            password: t.signIn.password,
            submit: t.signIn.submit,
            submitting: t.signIn.submitting,
          }}
          shared={{ passwordInput: t.shared.passwordInput, submitButton: t.shared.submitButton }}
          turnstileStrings={t.shared.turnstile}
          next={next}
        />
        <p className="mt-3 text-xs">
          <Link href="/forgot-password" className="font-medium text-accent hover:underline">
            {t.signIn.forgotPassword}
          </Link>
        </p>
      </div>

      <div className="my-6 flex w-full items-center gap-3 text-xs text-foreground-soft">
        <div className="h-px flex-1 bg-line" />
        {t.signIn.or}
        <div className="h-px flex-1 bg-line" />
      </div>

      <div className="w-full rounded-xl border border-line bg-surface p-5 shadow-[var(--shadow-sm)]">
        <h2 className="text-sm font-semibold">{t.signIn.magicHeading}</h2>
        <p className="mt-1 text-sm text-foreground-soft">
          {t.signIn.magicIntro}
        </p>

        {error === "rate_limited" && !passwordError && (
          <p role="alert" className="mt-3 rounded-lg bg-danger/10 px-4 py-2 text-sm text-danger">
            {t.signIn.errors.rate_limited}
          </p>
        )}
        {error === "invalid" && (
          <p role="alert" className="mt-3 rounded-lg bg-danger/10 px-4 py-2 text-sm text-danger">
            {t.common.invalidEmail}
          </p>
        )}
        {(error === "magic_captcha" || error === "magic_captcha_unavailable") && (
          <p role="alert" className="mt-3 rounded-lg bg-danger/10 px-4 py-2 text-sm text-danger">
            {error === "magic_captcha" ? t.common.captchaFailed : t.common.captchaUnavailable}
          </p>
        )}

        <form action={sendMagicLink} className="mt-3 space-y-3">
          {next && <input type="hidden" name="next" value={next} />}
          <label htmlFor="magic-link-email" className="sr-only">
            {t.common.emailLabel}
          </label>
          <input
            id="magic-link-email"
            type="email"
            name="email"
            required
            autoComplete="email"
            placeholder={t.common.emailPlaceholder}
            className="w-full rounded-lg border border-line bg-surface px-4 py-2.5 text-sm ltr-value outline-none focus:border-accent"
          />
          <TurnstileWidget className="flex justify-center" {...turnstile} />
          <SubmitButton
            label={t.signIn.magicSubmit}
            pendingLabel={t.common.sending}
            offlineMessage={offlineMessage}
            className="w-full rounded-lg border border-line px-4 py-2.5 text-sm font-semibold hover:border-accent hover:text-accent"
          />
        </form>
      </div>

      <p className="mt-6 text-sm">
        <Link href={withReturnPath("/sign-up", next)} className="font-medium text-accent hover:underline">
          {t.landing.createAccount}
        </Link>
      </p>
    </div>
  );
}
