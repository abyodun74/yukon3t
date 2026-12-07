import type { Metadata } from "next";
import { absoluteUrl } from "@/lib/seo";

const title = "Disclaimer | YuKon3t";
const description =
  "YuKon3t's Disclaimer: the limits on what we can promise about other users, user content, ads, calls, third-party links, availability and liability.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  // The one address search engines should index, whatever query string a link added (src/lib/seo.ts).
  alternates: { canonical: absoluteUrl("/legal/disclaimer") },
  openGraph: {
    type: "website",
    url: "/legal/disclaimer",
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

export default function DisclaimerPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-14 text-sm leading-relaxed">
      <h1 className="text-2xl font-semibold">Disclaimer</h1>
      <p className="mt-2 text-xs text-foreground-soft">Last updated: December 7, 2026</p>
      <p className="mt-4 text-foreground-soft">
        This page summarizes important limitations on what YuKon3t can
        promise you. It supplements, and should be read together with, our{" "}
        <a href="/legal/terms" className="text-accent">Terms of Service</a>{" "}
        and{" "}
        <a href="/legal/guidelines" className="text-accent">Community Guidelines</a>.
      </p>

      <h2 className="mt-8 font-semibold">No guarantee about other users</h2>
      <p className="mt-2 text-foreground-soft">
        We verify that an account controls the email address or phone number
        it signed up with, and we compute a trust score from account age, verification
        status, and report history. We do not perform government ID checks,
        background checks, or in-person identity verification. A
        &quot;Trusted&quot; or &quot;Established&quot; badge is a signal, not
        a certification — use your own judgment, especially before sharing
        personal information, meeting in person, or traveling to meet
        someone you connected with on YuKon3t.
      </p>

      <h2 className="mt-8 font-semibold">User-generated content</h2>
      <p className="mt-2 text-foreground-soft">
        Posts, messages, Circle and Channel content, Stories, and Collab
        Board listings are created by other members, not by YuKon3t. Content
        is not checked before it appears: our moderators review it when
        someone reports it. The only automatic check is on uploaded photos
        and video frames, for child sexual abuse material, and it can miss
        things. The text of chat messages and calls is not scanned or
        reviewed by us; our moderators see a message only if someone in the
        conversation reports it (see Section 5 of our{" "}
        <a href="/legal/terms" className="text-accent">Terms</a>). We do not
        endorse, verify, or take responsibility for the accuracy of any
        user-generated content, including travel tips, recommendations, or
        advice shared through Circles, Channels, or Collab Boards.
      </p>

      <h2 className="mt-8 font-semibold">Advertising</h2>
      <p className="mt-2 text-foreground-soft">
        YuKon3t displays paid ads submitted by third-party advertisers. We
        review ad creative before it goes live, but we do not verify the
        accuracy of any advertiser&apos;s claims and do not endorse any
        advertised product, service, or business. Clicking an ad takes you
        to a site or service outside YuKon3t that we do not control and are
        not responsible for — see &quot;Third-party services and links&quot;
        below. Ads are shown to all users on the same flat-rate basis and
        are not selected using your personal data.
      </p>

      <h2 className="mt-8 font-semibold">Calls and live sessions</h2>
      <p className="mt-2 text-foreground-soft">
        Voice/video calls and Collab live sessions are relayed through a
        third-party video provider. If a live session&apos;s host enables
        cloud recording, that recording is stored by our video provider, not
        verified by YuKon3t for content, and accessible to anyone the host
        or an admin shares it with. Anything you say or show during a call
        or live session is your own responsibility, just as with any other
        content on YuKon3t.
      </p>

      <h2 className="mt-8 font-semibold">Not professional advice</h2>
      <p className="mt-2 text-foreground-soft">
        Nothing on YuKon3t — including content shared in Circles, Channels,
        Collab Boards, direct messages, calls, or live sessions —
        constitutes legal, financial, medical, immigration, or
        travel-safety advice. Always verify important information (visa
        requirements, local laws, safety conditions) through official or
        professional sources before relying on it.
      </p>

      <h2 className="mt-8 font-semibold">Third-party services and links</h2>
      <p className="mt-2 text-foreground-soft">
        YuKon3t may contain links to third-party websites or reference
        third-party services we don&apos;t control, including advertiser
        links and the payment, video-calling, and notification providers
        described in our{" "}
        <a href="/legal/privacy" className="text-accent">Privacy Policy</a>.
        We are not responsible for the content, accuracy, or practices of
        any third party, including any site or service you access as a
        result of a connection made through YuKon3t.
      </p>

      <h2 className="mt-8 font-semibold">Service availability</h2>
      <p className="mt-2 text-foreground-soft">
        YuKon3t is provided on an &quot;as is&quot; and &quot;as
        available&quot; basis. We do not guarantee uninterrupted access, and
        features may change, be temporarily unavailable, or be discontinued
        as the product evolves.
      </p>

      <h2 className="mt-8 font-semibold">Limitation of liability</h2>
      <p className="mt-2 text-foreground-soft">
        To the fullest extent permitted by law, YuKon3t is not liable for
        any harm, loss, or damages arising from your interactions with other
        users, reliance on user-generated content, any advertisement or
        advertiser you interact with, or any in-person meeting or travel
        arranged as a result of using YuKon3t. Full terms are set out in
        Section 12 of our{" "}
        <a href="/legal/terms" className="text-accent">Terms of Service</a>.
      </p>

      <h2 className="mt-8 font-semibold">Questions</h2>
      <p className="mt-2 text-foreground-soft">
        If anything here is unclear, contact us using the details in our{" "}
        <a href="/legal/privacy" className="text-accent">Privacy Policy</a>.
      </p>
    </div>
  );
}
