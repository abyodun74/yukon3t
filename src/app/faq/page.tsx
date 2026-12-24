import type { Metadata } from "next";
import type { ReactNode } from "react";
import { HideInIosApp } from "@/components/hide-in-ios-app";
import { HideInNativeApp } from "@/components/hide-in-native-app";
import { coinStorePubliclyOpen, giftsOpenToEveryone } from "@/lib/coin-store";
import { resolveCoinOrigin } from "./content/coin-origin";
import { resolveGiftsRollout } from "./content/gifts-rollout";
import { BackButton } from "@/components/back-button";
import { ACCORDION_CARD, ACCORDION_GROUP, ACCORDION_LABEL, AccordionIndicator } from "@/components/accordion";
import { auth } from "@/lib/auth";
import { isChatBucketConfigured, isViewOnceConfigured } from "@/lib/storage";
import { chatMediaPrivateMode, chatMediaPrivateScope } from "@/lib/chat-media-flag";
import { PRIVATE_AVATARS_NOTE } from "./content/private-avatars";
import { PRIVATE_CHAT_MEDIA_NOTE } from "./content/private-chat-media";
import { getDictionary, getLocale, getSeoLocaleOverride } from "@/lib/i18n/server";
import { JsonLd } from "@/components/json-ld";
import { absoluteUrl, faqPageJsonLd, localizedPageMetadata } from "@/lib/seo";
import { localizedSeoPath } from "@/lib/seo-locale";
import { faqMarkupToText, reactNodeToText } from "./plain-text";
import { FaqAnswer } from "./answer";
import { faqContentFor } from "./content";
import type { FaqId, FaqSectionId } from "./ids";

// Title and description in the reader's language (dictionary `seo.faq`), with a canonical link and hreflang
// alternates for the `?lang=` addresses (src/lib/seo-locale.ts, src/lib/seo.ts). The title is absolute: it already
// carries the brand name, so the root layout's "%s | YuKon3t" template would double it.
export async function generateMetadata(): Promise<Metadata> {
  const [locale, seoLocale, dictionary] = await Promise.all([getLocale(), getSeoLocaleOverride(), getDictionary()]);
  return localizedPageMetadata({ path: "/faq", locale, seoLocale, text: dictionary.seo.faq });
}

// This file is the FAQ in English. The other languages are in content/, keyed by the same ids (ids.ts), and the
// page shows the reader's language (faqContentFor). A change to an answer here needs the same change in each of
// them: content.test.ts checks that every entry exists everywhere, not that it still says the same thing.
// id: the entry's anchor (/faq#id) and translation key; never changes once shipped.
// requiresViewOnce: only shown where view-once messages are actually switched on (isViewOnceConfigured).
// privateAvatarsNote: the answer gets one more paragraph, PRIVATE_AVATARS_NOTE (content/private-avatars.ts, every
// language), describing how profile pictures are stored.
// requiresPrivateChatMedia / privateChatMediaNote: only shown, or the answer only gets PRIVATE_CHAT_MEDIA_NOTE
// (content/private-chat-media.ts), while new chat media really is private (CHAT_MEDIA_PRIVATE=all with the chat
// bucket set up; CLAUDE.md "Private chat media"), so the page never claims it before it is true.
type Faq = {
  id: FaqId;
  q: string;
  a: ReactNode;
  requiresViewOnce?: boolean;
  privateAvatarsNote?: boolean;
  requiresPrivateChatMedia?: boolean;
  privateChatMediaNote?: boolean;
  // requiresCoinStore: only shown while the web coin store is open to everyone (COIN_STORE=all AND gifts open to all), so
  // the page never says coins can be bought before they can. hideInNativeApp: not shown inside the iOS or Android app
  // (nothing about buying is surfaced there). Translations mark the "granted by YuKon3t, can't be bought" sentences of two
  // entries with the markers resolved by resolveCoinOrigin (content/coin-origin.ts).
  requiresCoinStore?: boolean;
  hideInNativeApp?: boolean;
};

// Read once per server instance: the switch is an environment variable, so a change needs a deploy anyway.
const COIN_STORE_OPEN = coinStorePubliclyOpen();
// Gifts open to every member (GIFTS_OPEN=all): what-are-gifts-can-i-use then says so instead of "rolling out gradually".
// Translations use ⦃ ⦄ / ⦅ ⦆ (content/gifts-rollout.ts). Read once per server instance, like the coin store switch.
const GIFTS_OPEN = giftsOpenToEveryone();
// hideInIosApp: the ad-booking Q&A points at a web/Stripe purchase flow, which the native iOS app doesn't surface (see HideInIosApp).
type Section = { id: FaqSectionId; title: string; items: Faq[]; hideInIosApp?: boolean };

const heading = "Frequently asked questions";

const sections: Section[] = [
  {
    id: "meet-people-worldwide",
    title: "Meeting people around the world",
    items: [
      {
        id: "make-friends-other-countries",
        q: "How do I make friends from other countries on YuKon3t?",
        a: (
          <>
            Open Discover and filter by country or by what people are looking
            for: Friendship, Cultural Exchange, Professional, Community or
            Travel Tips. You can also search for a name, a username or an
            interest. When you find someone, tap Connect and say hello. On your
            own profile, pick what you&apos;re open to here, so people know why
            you joined. Once you&apos;re connected you can keep in touch with
            chat, Stories and voice or video calls.
          </>
        ),
      },
      {
        id: "find-people-home-country-language",
        q: "How can I find people from my home country or who speak my language?",
        a: (
          <>
            In Discover, set &ldquo;Filter by country&rdquo; to your home
            country to see people who chose it on their profile; search has the
            same country filter. Search also looks through names, usernames,
            bios and interests, so you can try the name of a language, a city
            or a culture. Members can list the languages they speak on their
            profile. For a group, look for a Circle about your country, culture
            or language, or start one.
          </>
        ),
      },
      {
        id: "pen-pals-cultural-exchange",
        q: "Is YuKon3t good for pen pals and cultural exchange?",
        a: (
          <>
            It can be. Choose Cultural Exchange as what you&apos;re open to,
            find people in other countries in Discover, and keep in touch with
            chat, Stories and voice or video calls. Messages written in another
            language show a Translate button. YuKon3t is not a language-lesson
            or tutoring app: it is for talking with people, not for lessons.
          </>
        ),
      },
      {
        id: "moved-abroad-meet-people",
        q: "I just moved abroad. How can I meet people and stay close to home?",
        a: (
          <>
            To meet people where you live now, use Discover or search with the
            country filter set to your new country, and look for Circles about
            your hobbies, your culture or your language. To stay close to home,
            connect with family and friends and keep in touch with chat,
            Stories and voice or video calls.
          </>
        ),
      },
      {
        id: "start-private-community-free-circle",
        q: "How do I start a private community or a free Circle?",
        a: (
          <>
            Create a Circle: creating and joining are always free. You choose
            whether it is public or private. A private Circle is invite-only,
            so nobody else can find it or ask to join, and you invite people
            from your connections. For skill swaps, mentorship or projects,
            post on a Collab Board, which can also be public or invite-only.
          </>
        ),
      },
      {
        id: "go-live-with-friends-guests",
        q: "How do I go live with friends, and how many guests can join?",
        a: (
          <>
            Tap &ldquo;Go Live&rdquo; and pick the people under &ldquo;Go live
            with&rdquo; (up to 10). Up to 10 guests can be on stage with you.
            &ldquo;Who can watch&rdquo; lets you choose Everyone, one of your
            Circles, or only the people you picked. As more people join the
            stage, video quality adjusts automatically so everything stays
            smooth.
          </>
        ),
      },
      {
        id: "safe-talk-people-other-countries",
        q: "Is it safe to talk to people from other countries on YuKon3t?",
        a: (
          <>
            Every account confirms an email address or a phone number before it
            can send messages. That is not an ID check, so it doesn&apos;t tell
            you who someone is. You can block someone you don&apos;t want to
            hear from, report them (see &ldquo;How do I report someone or
            something?&rdquo;), and choose who sees your posts and profile (see
            &ldquo;Who can see my posts and profile?&rdquo;). Use common sense:
            don&apos;t send money or share private details with people you
            haven&apos;t met.
          </>
        ),
      },
    ],
  },
  {
    id: "getting-around",
    title: "Getting around",
    items: [
      {
        id: "who-join-yukon3t",
        q: "Who can join YuKon3t?",
        a: (
          <>
            Anyone aged 16 or older. You&apos;ll be asked for your date of
            birth when you sign up. If you&apos;re 16 or 17, you can only use
            YuKon3t with the involvement and consent of a parent or legal
            guardian.
          </>
        ),
      },
      {
        id: "try-without-signing-up",
        q: "Can I try YuKon3t without signing up?",
        a: (
          <>
            When guest preview is switched on, yes: the yukon3t.com/try page
            has an &ldquo;Explore YuKon3t as a guest&rdquo; button, with no
            email and no password. A guest sees what a brand-new member sees:
            posts their authors set to Everyone, public Circles and their
            public channels, Muse videos, Collab Boards, Discover, and
            people&apos;s profiles (name, profile picture, bio,
            country and their Everyone posts), along with the comments, like
            counts and who-liked lists on those posts. A guest never sees
            anything a new member couldn&apos;t: no posts limited to
            connections, no private Circles or private channels, no messages,
            and no Stories (those are for connections). Guests can&apos;t
            post, comment, like or react, connect, subscribe, message, call,
            join or watch a live stream, vote, reply to events or report
            anything; tapping any of those offers to create a free account.
            A guest visit lasts at most 2 hours and then ends on its own.
            Guests never appear in search, Discover, member lists or
            &ldquo;who&apos;s online&rdquo;, and nobody is told that a guest
            looked at their profile or posts. What a guest visit stores is
            explained in the Privacy Policy.
          </>
        ),
      },
      {
        id: "where-find-everything",
        q: "Where do I find everything?",
        a: (
          <>
            On desktop, the top bar has links to Home, Discover, Circles,
            Collab Boards, Muse, Connections, Messages, and your Profile. On a
            phone, the six most-used sections (Home, Circles, Collab, Muse,
            Messages, Profile) sit in a bottom tab bar, and Connections is the
            person icon in the top bar — tap the ☰ menu in the top-right for
            Discover, Invite friends, Settings, and (for admins) Moderation
            tools.
          </>
        ),
      },
      {
        id: "swipe-between-tabs-instead-tapping",
        q: "Can I swipe between tabs instead of tapping?",
        a: (
          <>
            Yes, on a phone: swipe right anywhere on the screen to move
            forward through Home → Circles → Collab → Muse → Messages →
            Profile, wrapping back around to Home. Swipe left to move
            backward through the same tabs, wrapping the other way.
          </>
        ),
      },
      {
        id: "floating-button-back-to-top",
        q: "How do I get back to the top of a long page?",
        a: (
          <>
            Use the round floating button in the bottom corner. Pages that
            have one (Home, Messages, Circles, a Circle you can post in,
            Connections and your own profile) show it as a shortcut, such as
            + for a new post. Once you&apos;ve scrolled about a screen down,
            it turns into an up arrow: tap it to go straight back to the top.
            Closer to the top it&apos;s the shortcut again. With Reduce Motion
            turned on in your device&apos;s settings, it jumps to the top
            instead of scrolling.
          </>
        ),
      },
      {
        id: "go-back-previous-page",
        q: "How do I go back to the page I came from?",
        a: (
          <>
            Tap Back at the top of the page, or on Android use the
            phone&apos;s Back button or back gesture. Each Back returns to the
            page you were on before, one step at a time, back to the tabs in
            the bottom bar (Home, Circles, Collab, Muse, Messages, Profile). If
            a page was opened straight from a notification or a link, with
            nothing to go back to, Back takes you up to the section it belongs
            to instead, for example from a chat to Messages. On iPhone, use
            Back at the top of the page. In a browser, the browser&apos;s own
            back button goes back through the pages you visited.
          </>
        ),
      },
      {
        id: "difference-between-home-discover-connections",
        q: "What's the difference between Home, Discover, and Connections?",
        a: (
          <>
            <strong>Home</strong> is your feed — posts from people
            you&apos;re connected to and everyone who posts publicly,
            including posts in public Circles. Posts in a private Circle
            stay in that Circle and never show up here.{" "}
            <strong>Discover</strong>{" "}
            is how you find new people by country or interest.{" "}
            <strong>Connections</strong> is your list of accepted connections
            plus any pending requests you&apos;ve sent or received.
          </>
        ),
      },
      {
        id: "switch-between-light-dark-mode",
        q: "How do I switch between light and dark mode?",
        a: (
          <>
            Use the theme toggle next to Settings in the top bar (or in the
            ☰ menu on mobile). It follows your device by default, but you can
            pin it to light or dark.
          </>
        ),
      },
      {
        id: "yukon3t-work-iphones-accessibility-settings",
        q: "Does YuKon3t work with my iPhone's accessibility settings?",
        a: (
          <>
            Yes. The iPhone app works with Voice Control, and it follows
            your iPhone&apos;s text size: turn it up under
            Settings → Accessibility → Display &amp; Text Size → Larger Text
            and the text in YuKon3t grows with it, up to a little over twice
            its normal size. The top bar and the bottom tab bar only grow
            slightly, so every icon and tab still fits on screen. The app
            also respects Reduce Motion, and dark mode follows your device
            unless you pin it yourself.
          </>
        ),
      },
      {
        id: "megaphone-icon-next-bell",
        q: "What's the megaphone icon next to the bell?",
        a: (
          <>
            That&apos;s &ldquo;What&apos;s New&rdquo; — tap it for a running
            list of new features and updates we&apos;ve shipped. It lights up
            when there&apos;s something you haven&apos;t seen yet, and a real
            phone notification goes out the moment a new one is posted, so
            you don&apos;t have to remember to check. Each one appears in the
            language you use YuKon3t in when we&apos;ve written it in that
            language, otherwise in English. The phone notification follows
            the same rule, in the language your notifications are sent in.
          </>
        ),
      },
      {
        id: "search-app",
        q: "How do I search the app?",
        a: (
          <>
            Tap the magnifying-glass icon next to your notification bell.
            One search box covers people, Circles, group chats, and
            Collaborations at once — filter results by most relevant, most
            recent, oldest, &ldquo;current affairs&rdquo; (active in the last
            two weeks), or a specific country.
          </>
        ),
      },
      {
        id: "click-someones-name-almost-everywhere",
        q: "Why can I click someone's name almost everywhere?",
        a: (
          <>
            Any name or profile picture you see — in a chat, a comment, a
            connection list, a Circle&apos;s member list, and so on — links
            straight to that person&apos;s profile. It&apos;s the same
            click-through everywhere on purpose, so you never have to hunt
            for a &ldquo;view profile&rdquo; button.
          </>
        ),
      },
      {
        id: "some-people-disappear-from-discover",
        q: "Why do some people disappear from Discover?",
        a: (
          <>
            Discover only shows people you haven&apos;t already interacted
            with, connection-wise — once you send or receive a connection
            request, they drop out of Discover&apos;s results (whether it&apos;s
            still pending or already accepted). If a request gets declined,
            that person can reappear in Discover for a fresh attempt. The
            search icon at the top of Discover still finds them.
          </>
        ),
      },
      {
        id: "search-people-discover",
        q: "How do I find a specific person in Discover and connect with them?",
        a: (
          <>
            Tap the magnifying-glass icon at the top of Discover and type at
            least two letters of their name or @username. Results appear as
            you type, each with a button showing where you stand: Connect,
            Request sent, Accept (they&apos;ve already asked to connect with
            you) or Connected, plus Message. Only people who show up in
            Discover can be found here: verified accounts that haven&apos;t
            turned off &ldquo;Show my profile in Discover&rdquo;, and never
            anyone you&apos;ve blocked or who has blocked you. One search shows
            at most 60 people, so if the person you want isn&apos;t there,
            type more of their name. This box searches names and usernames
            only (the search page in the top bar also looks through bios and
            interests and has a country filter); email addresses, phone numbers and birthdays are never searched or
            shown.
          </>
        ),
      },
      {
        id: "new-member-alerts",
        q: "Why did I get a notification that someone just joined YuKon3t?",
        a: (
          <>
            When someone new finishes setting up their profile and has verified
            their account, YuKon3t lets people who use Discover know, so
            newcomers find people to connect with. Only people who show up in
            Discover themselves are announced: not someone who turned off
            &ldquo;Show my profile in Discover&rdquo;, not someone whose posts
            are visible to their connections only, and never anyone you&apos;ve
            blocked or who has blocked you. Each person is announced once, a
            little after they join. Your phone gets at most one of these every
            12 hours; when more people join, your notifications group them into
            one entry (&ldquo;Ada and 3 others just joined YuKon3t&rdquo;) that
            opens Discover with the newest people first. To stop them, untick
            New members in Settings → Notifications. To not be announced when
            you join, turn off &ldquo;Show my profile in Discover&rdquo; in
            Settings → Privacy right after you sign up.
          </>
        ),
      },
      {
        id: "home-split-into-sections-like",
        q: "Why is Home split into sections like Occupational, Entertainment, Politics, and Sports?",
        a: (
          <>
            Posts are grouped by the feed section the author picked in the
            composer (defaulting to General) so it&apos;s easier to browse
            what you care about. While you&apos;re on the page, each section
            adds new posts to the top automatically — usually within a few
            seconds, and within about half a minute when a lot is being
            posted at once — no need to refresh.
          </>
        ),
      },
      {
        id: "feed-muse-fresh-mix-latest",
        q: "Why does the order of Home and Muse change, and how do I see the newest first?",
        a: (
          <>
            By default, Home (each of its sections) and Muse show a fresh mix
            every 15 minutes instead of strictly newest first. Newer posts and
            videos are much more likely to be near the top, and older ones
            from the past week still turn up, so coming back later shows you
            something different. Anything posted since the current mix began,
            and your own posts from the last 24 hours, stay at the top, newest
            first. The order never changes while you&apos;re scrolling: a new
            mix only appears when you open or reload the page. The mix is
            worked out only from your account, the feed and the time, not
            from what you view, like or watch, and nothing new is recorded
            about you to make it. To go back to newest first, turn on the{" "}
            <strong>Latest</strong> switch at the top of Home or Muse. It
            applies to both and is remembered on that device until you turn
            it off.
          </>
        ),
      },
      {
        id: "update-the-app",
        q: "How do I update the app, and why am I asked to update?",
        a: (
          <>
            Most improvements reach you on their own — the app loads the
            latest YuKon3t every time you open it. Some changes need a new
            version of the app itself from Google Play or the App Store, and
            when one is out you may see an &ldquo;Update available&rdquo;
            banner: tap <strong>Update</strong> to open the store, then tap
            Update there. &ldquo;Not now&rdquo; hides the banner for 3 days.
            Rarely, when an older version can no longer work properly,
            you&apos;ll see an &ldquo;Update required&rdquo; screen instead —
            you can still open this FAQ or sign out from it, and everything
            works again as soon as you update. You can also update any time:
            open Google Play or the App Store, search for YuKon3t and tap
            Update. To send these notices, the app&apos;s version and build
            number and your phone&apos;s platform (Android or iPhone) are
            stored with its push notification token.
          </>
        ),
      },
      {
        id: "links-open-in-app",
        q: "Do links open in the YuKon3t app?",
        a: (
          <>
            Inside the app, yes. In the YuKon3t app for Android or iPhone,
            tapping a link to a YuKon3t page (yukon3t.com) in a chat, a post,
            a comment or a notification opens that page right in the app.
            Links to any other website open in your phone&apos;s browser. On
            the website, a YuKon3t link opens in the same tab and other
            sites open in a new one.
            <br />
            <br />
            Every link YuKon3t makes for you to share (a post, a Muse, a
            Circle, a collab, a group chat&apos;s link, or a link you copy by pressing
            and holding it) is a real https://yukon3t.com address, so it
            works wherever you send it. A YuKon3t link tapped in another
            app, like a text message, WhatsApp or an email, opens the
            website in your browser for now: opening those links straight
            in the app needs a newer version of the app, which isn&apos;t
            out yet.
          </>
        ),
      },
      {
        id: "app-opens-where-left-off",
        q: "Why does the app open where I left off?",
        a: (
          <>
            In the YuKon3t app for Android or iPhone, switching to another
            app and coming back returns you to the same screen: the chat,
            profile, Circle or Settings page you were on, or the post you
            were writing. New messages in an open chat load as soon as
            you&apos;re back, and if you were away for 2 minutes or more,
            the screen you&apos;re on refreshes in place without losing what
            you typed. If you tap a notification, the app goes to what the
            notification is about instead. If the app was fully closed (you
            swiped it away, or your phone closed it to free up memory), it
            starts on Home, like any fresh start.
            <br />
            <br />
            Hidden chats stay protected: the moment you leave the app with a
            hidden chat on screen, it locks and the screen is covered. When
            you come back you&apos;re asked for your PIN, and once you enter
            it you&apos;re back in the chat. If YuKon3t was updated while you
            were away, the app reloads onto the same page.
          </>
        ),
      },
      {
        id: "slow-connection-data-saver",
        q: "Does YuKon3t work on a slow or patchy connection?",
        a: (
          <>
            Yes. When your connection is slow (3G, weak 4G or 5G, busy
            Wi-Fi) or your phone&apos;s own data saver is on, YuKon3t
            adapts on its own: feed videos wait for you to tap play instead
            of starting as you scroll, Muse only loads the video you&apos;re
            watching, the feed loads fewer posts at a time, and the session
            isn&apos;t recorded for analytics. You can also choose it
            yourself in Settings → <strong>Data saver</strong>: Automatic
            (the default), On, or Off. The setting is saved on that device
            only.
            <br />
            <br />
            If something doesn&apos;t load, YuKon3t tries again on its own
            and shows a small &ldquo;Slow connection — retrying…&rdquo; note
            while it does. When you&apos;re offline you&apos;ll see a
            banner, and whatever didn&apos;t load picks up again once
            you&apos;re back online. Some things are outside YuKon3t&apos;s
            control and can still be slow: your carrier&apos;s signal,
            videos embedded from other sites, and call quality on a very
            weak connection (calls adjust their own video quality to the
            connection).
          </>
        ),
      },
      {
        id: "games-hub",
        q: "What is the Games page?",
        a: (
          <>
            <strong>Games</strong> is a page of puzzles you play on your own,
            at your own pace. On a phone, open it from the menu (☰) at the
            top; on a computer, from the links in the top bar. Pick a game
            from the list at the top (Sudoku, Memory Pairs, Merge, Four in a
            Row, Chess, Pool, Snooker, Word Tiles, Penalty Shootout, Ghost
            Racing, Tic-Tac-Toe, Jigsaw, Blackjack or Bowling), then a level: Beginner,
            Intermediate or Expert. Each game has its own levels.
            <br />
            <br />
            Your progress is yours alone: nobody else sees which puzzles or
            games you&apos;ve cleared, and there are no scores, rankings, timers or
            prizes. Games are for members: a guest preview can&apos;t play,
            and your account needs to be verified (by email or phone).
            <br />
            <br />
            Four in a Row can also be played with one of your connections or
            another member of one of your Circles or Collabs (see{" "}
            <a href="/faq#play-four-in-a-row">how Four in a Row works</a>). Those
            games show only who made four in a row in each game (and, in a best
            of three, how many of its games each player took), and they never
            open levels. Chess works the same way, against the computer or with
            someone (see <a href="/faq#play-chess">how Chess works</a>), and so
            do Pool and Snooker (see <a href="/faq#play-pool">how Pool works</a>{" "}
            and <a href="/faq#play-snooker">how Snooker works</a>) and Word
            Tiles (see <a href="/faq#play-word-tiles">how Word Tiles works</a>;
            it is the one game decided by points, counted only inside each game).
            Penalty Shootout is played against the computer or by two people on
            one device (see{" "}
            <a href="/faq#play-soccer">how Penalty Shootout works</a>); it is
            decided by goals, counted only inside each shootout.
            <br />
            <br />
            Ghost Racing is a time trial against a see-through ghost car: the
            computer&apos;s, or a run shared by one of your connections or
            another member of one of your Circles or Collabs (see{" "}
            <a href="/faq#play-ghost-racing">how Ghost Racing works</a>); it is
            the one game driven in real time, and a race&apos;s time is shown
            only inside that race.
            <br />
            <br />
            Tic-Tac-Toe is played against the computer or with someone, like
            Four in a Row (see{" "}
            <a href="/faq#play-tic-tac-toe">how Tic-Tac-Toe works</a>), and
            Jigsaw is a picture puzzle you put together on your own (see{" "}
            <a href="/faq#play-jigsaw">how Jigsaw works</a>).
            <br />
            <br />
            Blackjack is a card game against the dealer, never played for
            money or anything else (see{" "}
            <a href="/faq#play-blackjack">how Blackjack works</a>). Bowling is
            played against the computer, by two to four people on one device,
            or with someone like Four in a Row (see{" "}
            <a href="/faq#play-bowling">how Bowling works</a>); it is decided by
            the pins knocked down, counted only inside each game.
          </>
        ),
      },
      {
        id: "play-sudoku",
        q: "How does Sudoku work, and how do new levels open?",
        a: (
          <>
            Fill every row, every column and every 3 × 3 box with the digits
            1 to 9, each digit once. Tap a cell, then a number on the number
            pad (on a keyboard: arrow keys to move, 1 to 9 to fill a cell,
            Backspace to clear it). <strong>Notes</strong> lets you pencil in
            small candidate digits, <strong>Erase</strong> clears a cell,{" "}
            <strong>Undo</strong> takes back your last move, and{" "}
            <strong>Check</strong> marks any cell that breaks a rule (the same
            digit twice in a row, column or box) with a dotted red outline and
            a !; it never tells you whether a digit is the right one. Every
            puzzle has exactly one solution.
            <br />
            <br />
            When every cell is filled, your board is checked on our server,
            and if it&apos;s solved the puzzle counts as cleared. Beginner is
            always open. Clear 3 different Beginner puzzles to open
            Intermediate, and 3 different Intermediate puzzles to open Expert.
            When a level opens, the app celebrates with a short message,
            confetti and applause (the applause can be muted, and there is no
            confetti if your device is set to reduce motion). You can play a
            cleared puzzle again, but it only counts once.
            <br />
            <br />
            An unfinished puzzle is kept on that device (one per level), so you
            can leave and carry on later on the same phone or computer
            (signing out removes it); it isn&apos;t copied to your other
            devices. On our side we store only
            which puzzles you&apos;ve cleared: it is included when you
            download your data and deleted with your account. The puzzles are
            YuKon3t&apos;s own, made and checked by our own code.
          </>
        ),
      },
      {
        id: "play-memory-pairs",
        q: "How does Memory Pairs work?",
        a: (
          <>
            <strong>Memory Pairs</strong> is a game of face-down picture
            cards. Tap a card to turn it over, then another: if the two
            pictures match, the pair stays face up; if they don&apos;t, both
            turn back over after a moment (you can&apos;t turn a third card
            in the meantime). Find every pair to finish. Beginner has 12 cards
            (6 pairs), Intermediate 24 (12 pairs) and Expert 48 (24 pairs); on
            a phone the grid is narrower and taller. The cards show pictures
            only, no words, and each picture has its own shape as well as its
            own colour. On a keyboard, arrow keys move between cards and Enter
            or Space turns one over; a screen reader announces each card and
            each pair.
            <br />
            <br />
            Your turns are counted on screen for you only; there is no time
            limit. When every pair is matched, the cards you turned are sent
            to our server, which replays them to check the game is finished,
            and it counts as cleared. Clear 3 different Beginner games to
            open Intermediate, and 3 different Intermediate games to open
            Expert; the app celebrates each new level as it does in Sudoku. A
            game you&apos;ve already cleared counts once.
            <br />
            <br />
            An unfinished game is kept on that device (one per level) until
            you finish it, deal new cards or sign out; it isn&apos;t copied to
            your other devices. On our side we store only which games
            you&apos;ve cleared.
            <br />
            <br />
            A game can be checked for about a week after it was dealt: a saved
            game older than that is removed, and you start a new one. If you
            finish very soon after a game was dealt, checking it can take a few
            extra seconds.
          </>
        ),
      },
      {
        id: "play-merge",
        q: "How does Merge work?",
        a: (
          <>
            In <strong>Merge</strong>, swipe on the board (or use the arrow
            buttons under it, or the arrow keys or W, A, S, D on a keyboard) to
            slide every tile one way. Two tiles with the same number join into
            one tile of their sum, and after every move a new 2 (sometimes a 4)
            appears in an empty cell. Every tile shows its number as well as
            its own colour. Make the level&apos;s goal tile to clear it: a 512
            on Beginner&apos;s 5 × 5 board, a 1024 on Intermediate&apos;s 4 × 4
            board, and a 2048 on Expert&apos;s 5 × 5 board, which has 3 grey
            blocks marked with an X that never move and stop tiles. If no tile
            can move, the game is over: start over or try a new game.{" "}
            <strong>Undo last move</strong> takes back your most recent move.
            <br />
            <br />
            Your moves and your biggest tile are shown on screen for you only;
            there is no score and no time limit. When you make the goal tile,
            your moves (just their directions) are sent to our server, which
            replays them from the start of that game to check it, and the
            level counts as cleared; you can keep playing on that board, but
            it counts once. Clear 3 different Beginner games to open
            Intermediate, and 3 different Intermediate games to open Expert;
            the app celebrates each new level as it does in Sudoku.
            <br />
            <br />
            An unfinished game is kept on that device (one per level) until
            you clear it, start a new one or sign out; it isn&apos;t copied to
            your other devices. On our side we store only which games
            you&apos;ve cleared.
            <br />
            <br />
            A game can be checked for about a week after it was dealt: a saved
            game older than that is removed, and you start a new one. If you
            finish very soon after a game was dealt, checking it can take a few
            extra seconds.
          </>
        ),
      },
      {
        id: "play-four-in-a-row",
        q: "How does Four in a Row work, and can I play it with someone?",
        a: (
          <>
            Take turns dropping a disc into one of 7 columns; it falls to the
            lowest empty space. Line up four of your discs across, up and down,
            or diagonally to take the game; a full board with no line is a
            draw. Tap a column (or the numbered button above it). On a
            keyboard, Left and Right choose a column and Enter or Space drops a
            disc (keys 1 to 7 drop straight into that column); a screen reader
            announces every disc. The two players&apos; discs differ by a mark
            as well as a colour: one has a ring, the other a cross.
            <br />
            <br />
            <strong>Against the computer:</strong> you have the first move. The
            computer plays a little at random on Beginner, looks a move or two
            ahead on Intermediate, and searches several moves ahead on Expert.
            Make four in a row before it does to clear the game; your discs
            are then sent to our server, which replays the game against the
            same computer to check it. Clear 3 different Beginner games to open
            Intermediate, and 3 different Intermediate games to open Expert;
            the app celebrates each new level as it does in Sudoku. A game you
            leave isn&apos;t saved.
            <br />
            <br />
            <strong>With someone:</strong> choose <strong>With someone</strong>,
            then <strong>Invite someone to play</strong>, and pick{" "}
            <strong>Your connections</strong> and one of them, or one of your
            Circles or Collabs and a member of it. You can play anyone you are
            connected with (a connection request one of you sent and the other
            accepted), no Circle or Collab needed, or someone in the same
            Circle or Collab as you; never someone you have blocked or who has
            blocked you. They get a notification and have a
            day to answer; the person invited moves first. Each move is checked
            on our server, and the other player gets a notification when it is
            their turn (not while they are looking at the game). Only who made
            four in a row in that game is shown, and in a best of three how many
            of its games each of you took: there are no scores or rankings,
            nothing else is added up, and these games never open levels. Either player can
            resign (the game then goes to the other player, who gets a
            notification), and a game nobody moves in for a week ends without a
            result. When a game ends with a
            result (four in a row, a draw or a resignation; not a week without
            a move, or a game that couldn&apos;t go on), either of you can tap{" "}
            <strong>Play again</strong> to invite the other to a new game in
            the same Circle or Collab (or again as connections). It is an ordinary invite (a notification
            and a day to answer), and the first move goes to whoever
            didn&apos;t have it last time. If the other player already asked,
            tapping it starts the new game. A game with someone
            whose chat you have hidden stays behind your hidden-chats PIN.
            <br />
            <br />
            <strong>Best of three:</strong> when you invite someone, choose{" "}
            <strong>Single game</strong> or <strong>Best of three</strong>; the
            person you invite sees which before answering (group games are
            always single games). In a best of three, a game you take (four in a
            row, or the other player resigning) counts for you, and a draw counts
            for nobody. It is over when one of you has taken two games, or after
            five games if neither has (it then ends there, without a result). It
            also ends early, without a result, if one of its games ends without
            a result (a week without a move, or a game that couldn&apos;t go on),
            or if no next game starts within a week of the last one finishing.
            If the two of you can no longer play each other (one of you left
            the Circle or Collab, the connection ended, or one of you blocked
            the other), <strong>Next game</strong> isn&apos;t available, and the
            best of three ends by itself a week after its last game finished.
            The board shows which game of the best of three you are on and how
            many games each of you has taken. When a game in it finishes, either
            of you can tap <strong>Next game</strong>: the next game starts
            straight away (no new invite), the first move goes to whoever
            didn&apos;t have it last time, and the other player gets a
            notification only if the first move is theirs. Once a best of three
            is over, <strong>Another best of three</strong> sends an ordinary
            invite to a new one.
            To stop these notifications, turn off{" "}
            <strong>Game notifications</strong> in Settings → Notifications:
            your games still work and the Games page still shows whose turn it
            is.
            <br />
            <br />
            For games with someone, we store who invited whom, in which Circle
            or Collab (or that it is a game between connections), the moves and how the game ended; both players can see
            that game. A game started with Play again is a new game between the
            same two people that also notes which game it followed. A game in a
            best of three also notes its number and the first game of that best
            of three; how many games each of you took is worked out from those
            games each time, never stored, and nothing else is added up across
            games. It is included when you download your data
            and deleted with your account (or with the Circle or Collab).
          </>
        ),
      },
      {
        id: "play-chess",
        q: "How does Chess work, and can I play it with someone?",
        a: (
          <>
            Chess is played on an 8 × 8 board with the usual pieces and rules:
            castling (never out of, through or into check), en passant,
            promotion to a queen, rook, bishop or knight (a small chooser
            appears), check and checkmate. Tap one of your pieces to pick it up:
            the squares it can move to are marked (a dot for an empty square, a
            ring for a piece it can take); then tap one of them. On a keyboard,
            the arrow keys move around the board and Enter or Space picks a
            piece up and puts it down; you can also type a move such as e2e4 or
            Nf3. A screen reader announces every move in words. Each kind of
            piece has its own shape, not only its own colour, and the last move
            and a king in check are marked on the board and in each
            square&apos;s description. There are no clocks.
            <br />
            <br />
            <strong>Against the computer:</strong> you play White and move
            first. The computer plays loosely and makes mistakes on Beginner,
            looks a few moves ahead on Intermediate, and searches deeper on
            Expert. Checkmate it to clear the game; your moves are then sent to
            our server, which replays them against the same computer to check
            it. Clear 3 different Beginner games to open Intermediate, and 3
            different Intermediate games to open Expert; the app celebrates
            each new level as it does in Sudoku. <strong>Take back my move</strong>{" "}
            undoes your last move and the computer&apos;s answer. A game is a
            draw by stalemate, when the same position comes up three times,
            after fifty moves each with no capture and no pawn move, or when
            neither side has enough pieces left to checkmate; a draw clears
            nothing. An unfinished game is kept on that device (one per level)
            until you finish it, start a new one or sign out; it isn&apos;t
            copied to your other devices. On our side we store only which games
            you&apos;ve cleared. A game can be checked for about a week after
            it was dealt, and if you win very quickly, checking it can take a
            few extra seconds.
            <br />
            <br />
            <strong>With someone:</strong> choose <strong>With someone</strong>,
            then <strong>Invite someone to play</strong>, and pick one of your
            connections, or one of your Circles or Collabs and a member of it,
            exactly as for Four in a Row.
            The person invited plays White and moves first. After a game with a
            result, <strong>Play again</strong> works as in Four in a Row, and
            White passes to the other player. Each move is checked on our
            server, and the other player gets a notification
            when it is their turn (turn off <strong>Game notifications</strong>{" "}
            in Settings → Notifications to stop them). There is no takeback in
            these games. A game can be a <strong>Best of three</strong>, with{" "}
            <strong>Next game</strong>, as in Four in a Row. Only how each game
            ended is shown, and in a best of three how many of its games each of
            you took: there are no scores or rankings, nothing else is added up,
            and these games never open levels. Either player
            can resign, a game nobody moves in for a week ends without a
            result, and a game with someone whose chat you have hidden stays
            behind your hidden-chats PIN. We store who invited whom, in which
            Circle or Collab (or that it is a game between connections), the moves and how the game ended; it is included
            when you download your data and deleted with your account (or with
            the Circle or Collab).
          </>
        ),
      },
      {
        id: "play-pool",
        q: "How does Pool work, and can I play it with someone?",
        a: (
          <>
            Pool here is a simplified 8-ball on a 3D table (or a flat table seen
            from above, if your device can&apos;t show 3D). Break, then pot your
            group: solids 1 to 7 or stripes 9 to 15, decided by the first ball
            you pot after the break. Then pot the 8-ball. Pot one of yours to
            keep shooting. A foul (the cue ball going in, touching no ball,
            touching the wrong ball first, or no ball reaching a cushion after
            the contact) gives the other side the cue ball in hand anywhere on
            the table. If the 8-ball goes in before your group is cleared, or
            with a foul, the game goes to the other side. Pockets aren&apos;t
            called. Every ball shows its number, and the stripes carry a white
            band, so nothing depends on colour alone.
            <br />
            <br />
            To shoot: aim by dragging on the table (from above, press where you
            want to aim; from behind the cue ball, drag sideways to turn), then
            set the strength and, if you like, side spin and top or back spin,
            and press <strong>Shoot</strong>. A dotted line shows where the cue
            ball will meet the first ball. On a keyboard, the Aim control turns
            with the arrow keys, strength and spin use the arrow keys too, and
            Enter shoots; with the cue ball in hand, the arrow keys move it and
            Enter puts it down. A screen reader hears what each shot did. If
            your device is set to reduce motion, the balls still roll and
            collide as usual (the table
            never moves its camera). There are no clocks.
            <br />
            <br />
            <strong>Against the computer:</strong> you break. The computer is
            loose on Beginner, more careful on Intermediate, and plans its
            position on Expert. Pot the 8-ball legally to clear the game (if
            the computer pots it too early or with a foul, the game is yours
            too); your shots are then sent to our server, which replays them
            through the same physics against the same computer to check it.
            Clear 3 different Beginner games to open Intermediate, and 3
            different Intermediate games to open Expert. A game that reaches 60
            of your shots without an end is a draw. An unfinished game is kept
            on that device (one per level) until you finish it, start a new
            one or sign out. On our side we store only which games you&apos;ve
            cleared. A game can be checked for about a week after it was dealt,
            and if you finish very quickly, checking it can take a few extra
            seconds.
            <br />
            <br />
            <strong>With someone:</strong> exactly as for Chess, with one of
            your connections or in one of your Circles or Collabs. The person invited breaks;{" "}
            <strong>Play again</strong> works as in Four in a Row, and the break
            passes to the other player. Every shot is played
            on our server with the same physics, which decides what happened
            and whose turn it is; the other player sees your shot play out and
            gets a notification when it is their turn (turn off{" "}
            <strong>Game notifications</strong> in Settings → Notifications to
            stop them). A game can be a <strong>Best of three</strong>, as in
            Four in a Row. Only how each game ended is shown, and in a best of
            three how many of its games each of you took: nothing else is added
            up or compared, and these games never open levels. We store who
            invited whom, where, the shots (direction, strength, spin and where
            the cue ball was placed) and how the game ended; it is included
            when you download your data and deleted with your account (or with
            the Circle or Collab).
          </>
        ),
      },
      {
        id: "play-snooker",
        q: "How does Snooker work, and can I play it with someone?",
        a: (
          <>
            Snooker here is six-red snooker, kept simple: nothing is counted.
            Pot a red, then any colour (it goes back on its spot), and repeat.
            When the reds are gone, pot the colours in order: yellow, green,
            brown, blue, pink, black (each colour shows its place in that order,
            1 to 6, so nothing depends on colour alone). Pot a ball you can play
            to keep shooting. A foul (the cue ball going in, touching no ball,
            touching a ball that isn&apos;t on first, or potting a ball that
            isn&apos;t on) gives the other side the cue ball in hand in the D,
            and any colour that went in comes back. Whoever pots the final
            black takes the game; potting it with a foul hands the game over.
            <br />
            <br />
            Aiming, spin, the keyboard, the screen reader, reduced motion and
            the flat table work exactly as in Pool. <strong>Against the
            computer:</strong> you break from the D, and clearing a game, the
            levels (3 clears each), the check on our server, the device save and
            the week-long check window work as in Pool; a game that reaches 90
            of your shots without an end is a draw. <strong>With
            someone:</strong> as in Pool, the person invited breaks,{" "}
            <strong>Play again</strong> passes the break to the other player,
            and our server plays every shot. A game can be a{" "}
            <strong>Best of three</strong>, as in Four in a Row. We store the
            same things as for Pool.
          </>
        ),
      },
      {
        id: "play-word-tiles",
        q: "How does Word Tiles work, and can I play it with someone?",
        a: (
          <>
            Word Tiles is our own word game on a 15 × 15 board. Each player has
            seven tiles. Take turns laying tiles in one row or one column to
            make words joined to the tiles already on the board; the first word
            covers the star in the middle. Every word you make, across and down,
            must be in the word list. <strong>The word list is English only for
            now</strong> (the public-domain ENABLE list), whatever language you
            use YuKon3t in. Each tile shows its letter and its points; a blank
            tile can be any letter you choose and is worth 0. Squares marked
            2L or 3L double or triple a new tile on them, 2W or 3W double or
            triple the whole word (only when you put a new tile there), and
            playing all seven tiles at once adds 40. Instead of playing, you can
            swap tiles (while at least 7 are left in the bag) or pass. When the
            bag is empty and someone plays their last tile, or after six turns
            in a row with no tiles played, the game ends: tiles left on a rack
            count against it, and the higher total takes that game. A word that
            isn&apos;t in the list is simply refused and it&apos;s still your
            turn. While you lay tiles you see the words they make and their
            points, and whether each word is in the list. There are no clocks.
            <br />
            <br />
            Tap a tile, then a square (tap a tile you just placed to take it
            back), or drag tiles onto the board. On a keyboard, arrow keys move
            around the board, typing a letter puts that tile on the highlighted
            square, Backspace takes it back and Enter plays; a screen reader
            announces every move. Premium squares are marked with text, not
            colour alone. On a small screen, <strong>Zoom in</strong> makes the
            squares bigger and lets you scroll around the board.
            <br />
            <br />
            <strong>Against the computer:</strong> you go first. The computer
            often plays short, easy words and sometimes passes in Beginner,
            plays one of its better words in Intermediate, and looks for its
            best word while keeping good tiles in Expert. Finish a game with
            more points than the computer to clear it; your turns are then sent
            to our server, which replays the whole game against the same
            computer to check it. Clear 3 different games of a level to open
            the next one. An unfinished game is kept on that device (one per
            level) until you finish it, start another or sign out. We only keep
            which games you cleared, never your points.
            <br />
            <br />
            <strong>With someone:</strong> as in Chess, invite one of your
            connections or a member of one of your Circles or Collabs; the person invited goes first. After a
            game with a result, <strong>Play again</strong> works as in Four in
            a Row: the other player goes first and the tiles are dealt afresh.
            Our
            server deals the tiles and checks every word; each of you sees only
            your own tiles and how many are left in the bag (never the other
            rack or the order of the bag). A game can be a{" "}
            <strong>Best of three</strong>, as in Four in a Row (not a group
            game). Points are shown only inside that one game, and a best of
            three counts only how many of its games each of you took: nothing
            else is added up across games or compared, and these games never
            open levels. Either of you can resign, a game nobody
            plays for a week ends without a result, and you can turn off
            <strong> Game notifications</strong> in Settings → Notifications.
            We store who invited whom, where, the turns (the tiles placed, and
            for a swap the tiles swapped) and how the game ended; your data
            download shows the turns as both players saw them (a swap as how
            many tiles). It is deleted with your account (or with the Circle or
            Collab).
            <br />
            <br />
            <strong>Group games (3 or 4 players):</strong> choose{" "}
            <strong>Start a group game</strong>, a Circle or Collab, then 2 or 3
            of its members. Each has a day to answer. The game starts by itself
            once everyone has answered and at least 3 players (you included) are
            in, or the host can start it with 3 or more; anyone who hasn&apos;t
            answered by then is left out, and with fewer than 3 it doesn&apos;t
            start. The host can cancel it before it starts. Our server draws the
            turn order at random. Everyone sees the board, every word played,
            each player&apos;s points in that game and how many tiles each player
            holds, but only their own tiles; every rack is shown when the game
            ends. Anyone can leave at any time: their tiles go back into the bag
            and the game goes on while at least 2 remain; the last one left takes
            the game. A player whose turn it is and who doesn&apos;t play for a
            week is taken out the same way. The game ends when the bag is empty
            and someone plays their last tile (they get the points of the tiles
            left on everyone else&apos;s rack), or after twice as many turns in a
            row without a tile as there are players still in (each loses the
            points of their own tiles left). The most points take the game;
            players level on points share it. Only the player whose turn it is
            gets a &ldquo;your turn&rdquo; notification. A block between any two
            players ends the game for everyone without a result. Your data
            download shows your own place, status and the moves as everyone saw
            them (a swap as how many tiles), never anyone&apos;s tiles. When
            the game starts, everyone in it is told who goes first. Before it
            starts, a block between two people only takes one of them out of
            the game, without telling anyone why.
          </>
        ),
      },
      {
        id: "play-soccer",
        q: "How does Penalty Shootout work?",
        a: (
          <>
            Penalty Shootout is our own penalty-kick game on a 3D pitch. The two
            sides take turns kicking and keeping goal, five kicks each; score more
            goals than the other side to take the shootout. If one side
            can&apos;t catch up, it ends early. Level after five each, it goes to
            sudden death, one kick each at a time, for up to five more rounds; a
            shootout still level after that is a draw. There&apos;s no clock:
            every choice waits for you, and nothing depends on your reactions.
            <br />
            <br />
            <strong>Kicking:</strong> choose where to aim in the goal (tap or
            drag on the goal, or use the grid below it), the{" "}
            <strong>Power</strong> and the <strong>Curl</strong>. Harder kicks
            are harder to save, but more likely to go wide, over the bar or off
            the woodwork. <strong>In goal:</strong> pick one of six places to
            dive (left, middle or right, low or high), then{" "}
            <strong>Dive</strong>; the keeper only saves kicks that come near
            where they dive. Left and right are always as seen from the penalty
            spot. On a keyboard, the arrow keys move around the grids and Enter
            kicks or dives; a screen reader announces every kick (&quot;Kick 3:
            Comets number 9 (…) scores, top left corner&quot;). Players are told
            apart by their shirt numbers, never by colour alone.
            <br />
            <br />
            A goal brings a big &quot;GOOOOAL!&quot;, confetti, a flash in the
            club&apos;s colours and a crowd roar; a save or a miss, a quieter
            moment. The sound is made on your device (no recordings), follows
            the iPhone&apos;s silent switch and can be muted with the speaker
            button. If your device is set to reduce motion, the kick and the
            dive still play, only the confetti is left out (the sound still
            plays unless you mute it). If your device can&apos;t show 3D, you see a simpler view of the
            goal and everything works the same.
            <br />
            <br />
            <strong>Against the computer:</strong> you kick first. In Beginner
            the computer chooses almost at random, in Intermediate it leans
            towards where you kick and dive most, and in Expert it tries to read
            your patterns (always the same side, or switching sides). Take the
            shootout to clear it; your choices are then sent to our server,
            which replays the whole shootout against the same computer to check
            it. A draw clears nothing. Clear 3 different shootouts of a level to
            open the next one. An unfinished shootout is kept on that device
            (one per level) until you finish it, start another or sign out, and
            can be checked for about a week.
            <br />
            <br />
            <strong>Two players, one device:</strong> each of you picks a club
            and you take turns; the kicker chooses in secret, then hands the
            device to the keeper. These shootouts are not sent anywhere, not
            saved and never open levels. Playing online against someone else
            isn&apos;t available yet.
            <br />
            <br />
            Every club, player, colour and crest is made up for this game: no
            real league, club, player, stadium or sponsor is used. We keep only
            which shootouts you cleared against the computer, never your goals.
          </>
        ),
      },
      {
        id: "play-ghost-racing",
        q: "How does Ghost Racing work?",
        a: (
          <>
            Ghost Racing is our own racing game on a 3D track. It&apos;s a time
            trial: you drive every lap and try to cross the finish line before
            the ghost car, a see-through car replaying a whole run. The ghost
            never touches you (you can drive straight through it) and nothing is
            live: there&apos;s never anyone else on the track with you. Each
            level has its own original track: Harbour Loop (Beginner, a wide
            oval-ish loop, 3 laps), Quarry Switchback (Intermediate, a chicane
            and hairpins, 2 laps) and Lantern Gardens (Expert, a tight technical
            sequence, 2 laps).
            <br />
            <br />
            <strong>Driving:</strong> on a phone, touch and hold the left or
            right half of the track, or the arrow buttons below it, to steer (the
            longer you hold, the more the car turns); hold{" "}
            <strong>Brake</strong> to slow down.{" "}
            <strong>Accelerate automatically</strong> (on to start with for
            Beginner) speeds the car up whenever you aren&apos;t braking; turn it
            off and hold <strong>Accelerate</strong> instead. On a keyboard, the
            arrow keys or W, A, S, D steer and accelerate and Space brakes. Tilting
            the phone is never used. Stay on the road: the grass beyond the red
            and white kerbs slows you down and the barriers stop you. Pass every
            checkpoint in order; a lap counts at the finish line only after all
            of them, so there are no shortcuts. A minimap shows you and the
            ghost; a screen reader hears the 3, 2, 1, GO, each lap and how the
            race ended.
            <br />
            <br />
            <strong>Times:</strong> a race&apos;s time is shown only at its end,
            to say how that one race went (&quot;You finished 2.4 seconds ahead
            of the ghost&quot;). There are no lap times, lists of times or
            rankings anywhere, and no time is kept.
            <br />
            <br />
            <strong>Against the computer:</strong> the computer&apos;s ghost
            drives the racing line at its level&apos;s pace and makes a few
            mistakes (more in Beginner, fewer in Expert). Finish ahead of it to
            clear the race; your inputs (which way you steered and which pedal
            you pressed, 60 times a second) are then sent to our server, which
            replays your whole run and the computer&apos;s to check it. Clear 3
            different races of a level to open the next. A race can be checked
            for about a week; if you finish very soon after it was set up, the
            check may take a few seconds longer.
            <br />
            <br />
            <strong>Assisted run:</strong> steering happens in real time, so a
            normal race can&apos;t be driven with a screen reader. An assisted
            run steers along the line and holds a steady speed for you; you
            choose when to brake (Space, the down arrow or the Brake button), and
            each bend is announced before you reach it. Assisted runs are for
            practice: they don&apos;t open levels and can&apos;t be shared.
            <br />
            <br />
            <strong>Ghosts from your connections, Circles and Collabs:</strong>{" "}
            after a race you can share your finished run with your connections,
            or to one of your Circles or Collabs; the people you share it with
            can race it as a ghost on any of the three tracks, whatever their
            levels. Sharing again on the same track in the same place replaces
            your earlier run, and you can delete yours at any time under
            &quot;Runs you&apos;ve shared&quot;. A run shared with your
            connections can be raced by everyone who is connected with you at
            the time (including people you connect with later); someone who is
            no longer connected with you (a block, for example, removes the
            connection) stops seeing it straight away. A run shared to a Circle
            or Collab is seen only by its members, and only while you&apos;re
            both members. Either way, nobody sees it across a block between you;
            nobody is notified when someone races it, and these races never open
            levels. Before saving, our server replays the run to check it
            finishes. We store the run&apos;s inputs, its finish (as a count of
            the game&apos;s steps), the track and where you shared it (your
            connections, or which Circle or Collab); it&apos;s in your data
            download and is deleted with your account, or with the Circle or
            Collab.
            <br />
            <br />
            If your device can&apos;t show 3D, you see a view from above and
            everything works the same. On slower phones the picture is
            simplified automatically; the race itself never depends on how fast
            your phone draws. If your device is set to reduce motion, there&apos;s
            no camera shake, dust or confetti (the race still plays). The finish
            brings applause (or a quieter sound if the ghost got there first),
            made on your device; mute it with the speaker button. There&apos;s no
            engine sound. Every track, car and number is made up for this game.
            <br />
            <br />
            An honest limit: as with every game here, a modified app could build
            a run offline that would pass the check; we make that harder (each
            race carries a sealed code for your account, and a run can&apos;t be
            checked sooner than it could really have been driven; our server
            also refuses a run steered entirely by Assisted run, and steering
            the game&apos;s own controls can&apos;t produce or that changes more
            than 30 times a second), but we can&apos;t rule it out.
          </>
        ),
      },
      {
        id: "play-tic-tac-toe",
        q: "How does Tic-Tac-Toe work, and can I play it with someone?",
        a: (
          <>
            Take turns putting your mark in an empty square: one player is X (a
            cross), the other O (a ring), so the marks differ by shape, not only
            by colour. Make a line of your marks across, up and down, or
            diagonally to take the game; a full board with no line is a draw.
            Tap a square. On a keyboard, the arrow keys move between squares,
            Home and End go to the start and end of a row, and Enter or Space
            puts your mark down; a screen reader announces every mark, and the
            squares of the finished line are outlined and labelled.
            <br />
            <br />
            <strong>Against the computer:</strong> you are X and go first. Each
            level has its own board: Beginner is the classic 3 × 3 board, three
            in a row, against a computer that plays a little at random;
            Intermediate is a 4 × 4 board, three in a row, against a computer
            that looks a move or two ahead (whoever moves first can always make
            a line there, but only by setting up two threats at once); Expert is
            a 5 × 5 board, four in a row, against a computer that searches
            several moves ahead and slips now and then. Make your line before it
            does to clear the game; your squares are then sent to our server,
            which replays the game against the same computer to check it. Clear
            3 different Beginner games to open Intermediate, and 3 different
            Intermediate games to open Expert; the app celebrates each new level
            as it does in Sudoku. A game you leave isn&apos;t saved.
            <br />
            <br />
            <strong>With someone:</strong> choose <strong>With someone</strong>,
            then invite one of your connections or a member of one of your
            Circles or Collabs, exactly as in
            Four in a Row (see{" "}
            <a href="/faq#play-four-in-a-row">how Four in a Row works</a>).
            Whoever invites chooses the level, which is the board: Beginner
            (3 × 3, three in a row), Intermediate (4 × 4, three in a row) or
            Expert (5 × 5, four in a row, the one already chosen). The person
            invited sees the level before answering, and playing again keeps
            it. On 3 × 3, two careful players usually draw; on 4 × 4, whoever
            moves first can always force a line, but the first move alternates
            every game (with Play again and in each Next game of a best of
            three too), so it evens out over games. The person invited is X
            and moves first; with{" "}
            <strong>Play again</strong> (as in Four in a Row), X passes to the
            other player. A game can be a <strong>Best of three</strong>, as in
            Four in a Row. Only who made a line in that game is shown, and in a
            best of three how many of its games each of you took: there are no
            scores or rankings, nothing else is added up, and these games never
            open levels. Notifications, resigning, the one-week end and what we
            store work as they do in Four in a Row.
          </>
        ),
      },
      {
        id: "play-jigsaw",
        q: "How does Jigsaw work?",
        a: (
          <>
            <strong>Jigsaw</strong> is a picture cut into interlocking pieces
            that start shuffled in a tray under the board. Choose a piece, then
            the space where you think it belongs, or press and hold the piece,
            then drag it onto the board (a mouse drags straight away). A piece in its own space snaps in; anywhere else it goes back
            to the tray. Beginner has 9 pieces (3 × 3), Intermediate 20 (4
            across, 5 down) and Expert 48 (6 across, 8 down); every level has 99
            pictures.
            <br />
            <br />
            Every picture is drawn for YuKon3t by our own code (hills, a city by
            the water, a patchwork quilt or a reef), made on your device from
            the game&apos;s code: no picture is downloaded or uploaded.{" "}
            <strong>Show numbers</strong> puts each piece&apos;s space number on
            the piece and on the board, so you can match pieces without relying
            on colour; <strong>Edge pieces first</strong> moves the corner and
            edge pieces to the front of the tray; and{" "}
            <strong>Peek at the picture</strong> shows the whole picture faintly
            on the board. On a
            keyboard, in the tray the arrow keys move between pieces and Enter
            or Space picks one up; on the board the arrow keys move between
            spaces and Enter or Space puts it down; Escape lets go. A screen
            reader announces each try.
            <br />
            <br />
            Your moves are counted on screen for you only; there is no time
            limit. When every piece is in place, the order of your tries is sent
            to our server, which replays them to check the picture is complete,
            and it counts as cleared. Clear 3 different Beginner pictures to
            open Intermediate, and 3 different Intermediate pictures to open
            Expert; the app celebrates each new level as it does in Sudoku. A
            picture you&apos;ve already finished counts once.
            <br />
            <br />
            An unfinished picture is kept on that device (one per level) until
            you finish it, start a new one or sign out; it isn&apos;t copied to
            your other devices. On our side we store only which pictures
            you&apos;ve finished. A picture can be checked for about a week after
            it was dealt; if you finish very soon after, checking it can take a
            few extra seconds.
          </>
        ),
      },
      {
        id: "play-blackjack",
        q: "How does Blackjack work? Is it played for money?",
        a: (
          <>
            <strong>No, never.</strong> Blackjack in YuKon3t has no money, no
            coins and nothing to buy, collect or keep: a hand
            is simply yours, the dealer&apos;s or a tie, and the game has no
            link to anything you can buy in the app.
            <br />
            <br />
            Get closer to 21 than the dealer without going over. Number cards
            count as their number, pictures as 10 and an ace as 1 or 11. The
            dealer shows one card and keeps one face down, then draws until
            reaching 17. <strong>Hit</strong> takes another card,{" "}
            <strong>Stand</strong> keeps your hand, and <strong>Double</strong>{" "}
            (on your first two cards only) takes exactly one more card and makes
            that hand count twice, either way. 21 with your first two cards is a
            blackjack. On a keyboard: H, S and D. Every card shows its suit as a
            symbol and a letter, and a screen reader announces each card and
            total.
            <br />
            <br />
            A round is a race of hands. Beginner: one deck, the dealer stops on
            every 17, a suggested move is shown, and you need 3 hands before the
            dealer takes 4. Intermediate: the same table without suggestions, 3
            hands before the dealer&apos;s 3. Expert: a shoe of six decks, the
            dealer also draws on a soft 17, and you need 4 hands before the
            dealer&apos;s 3. Clear 3 different Beginner rounds to open
            Intermediate, and 3 different Intermediate rounds to open Expert.
            <br />
            <br />
            The cards of each round are shuffled from a number our server picks,
            so when you take a round, your moves are sent to our server, which
            deals the same round again to check it. On our side we store only
            which rounds you&apos;ve cleared; nothing is saved on your device.
          </>
        ),
      },
      {
        id: "play-bowling",
        q: "How does Bowling work, and can I play it with someone?",
        a: (
          <>
            <strong>Bowling</strong> is ten-pin bowling on a 3D lane (or a flat
            lane seen from above on a device that can&apos;t show 3D; it plays
            the same). Choose where to stand, the aim, the power and the curve
            with the sliders, or tap the lane to point the throw there, then
            roll. Every throw wobbles a little, and harder throws wobble more.
            On a keyboard the arrow keys change a slider and Enter rolls; a
            screen reader announces each throw and the pins still standing.
            <br />
            <br />
            Scoring is standard: two balls a frame, a strike (X) counts 10 plus
            your next two balls, a spare (/) 10 plus your next ball, and a
            perfect game is 300. The scoresheet shows each player&apos;s frames
            and running totals for that one game only.
            <br />
            <br />
            <strong>Against the computer:</strong> you take frames in turn and
            clear the game by finishing ten frames with a higher total than the
            computer (a tie clears nothing). Beginner, Intermediate and Expert
            make the computer steadier. Clear 3 different Beginner games to
            open Intermediate, and 3 different Intermediate games to open
            Expert. Your throws are sent to our server, which replays the whole
            game against the same computer to check it. Your highest total on
            each level is shown to you only and kept only on that device, with
            an unfinished game per level, until you sign out; on our side we
            store only which games you&apos;ve cleared.
            <br />
            <br />
            <strong>Two to four players, one device:</strong> pass the phone
            around, each player bowling a whole frame. At the end the game says
            who took that game. Nothing is sent, saved or added up across
            games, and these games never open levels.
            <br />
            <br />
            <strong>With someone:</strong> choose <strong>With someone</strong>,
            then <strong>Invite someone to play</strong>, and pick one of your
            connections, or one of your Circles or Collabs and a member of it,
            exactly as for Four in a Row. The person invited bowls first, and
            each of you bowls a whole frame in turn. You aim as usual; our
            server then releases the throw with a small random wobble it adds,
            so nobody can cheat, and works out which pins fall with the same
            physics. The lane plays back where your ball really went, and the
            other player sees your throws play out too. The higher total after
            ten frames takes that game; equal totals are a draw (there is no
            roll-off). The other player gets a notification when it becomes
            their turn (once you finish your frame, not after every ball) and
            when the game ends; turn off <strong>Game notifications</strong> in
            Settings → Notifications to stop them. <strong>Play again</strong>{" "}
            and <strong>Best of three</strong> work as in Four in a Row, and the
            first ball passes to the other player each time. Either player can
            resign, a game nobody bowls in for a week ends without a result, and
            a game with someone whose chat you have hidden stays behind your
            hidden-chats PIN. Only how each game ended is shown (with its two
            totals), and in a best of three how many of its games each of you
            took: there is no ranking, nothing is added up across games, and
            these games never change your own highest total or open levels. We
            store who invited whom, where, every throw as you aimed it (where
            you stood, the aim, the power and the curve) and how the game ended;
            the random secret behind the wobble never leaves our server. It is
            included when you download your data and deleted with your account
            (or with the Circle or Collab).
            <br />
            <br />
            <strong>Quick game:</strong> when you invite someone,{" "}
            <strong>Type of game</strong> lets you choose{" "}
            <strong>Full game</strong> (the ten frames above) or{" "}
            <strong>Quick game</strong>. In a quick game you each get three
            throws, taking turns, and every throw starts at a full rack of ten
            pins (so there are no frames, spares or bonuses). The pins you knock
            down are added up: the higher total takes the game, and equal totals
            are a draw (there is no roll-off). A quick game is always a single
            game, never a best of three; <strong>Play again</strong> starts
            another quick game, and the first throw passes to the other player.
            Our server releases every throw with the same random wobble, the
            other player gets a notification after each of your throws, and
            resigning, a week without a throw and hidden chats work as in a full
            game. We also store whether a game is a quick game, and that is
            included when you download your data.
            <br />
            <br />
            <strong>Sound:</strong> Bowling has sound effects made on your
            device (the ball rolling, pins falling, a little chime on a strike
            or spare). They are on by default, only start after your first
            tap, and the &ldquo;Sound&rdquo; button beside the lane turns them
            on or off. That choice stays on this device only and is never sent
            anywhere. An iPhone on silent plays nothing.
          </>
        ),
      },
    ],
  },
  {
    id: "android-app",
    title: "The Android app",
    items: [
      {
        id: "app-opens-chrome-instead-full",
        q: "The app opens in Chrome instead of full-screen — how do I fix that?",
        a: (
          <>
            If you tapped a YuKon3t link in another app (a text message,
            WhatsApp, an email) and it opened yukon3t.com in Chrome,
            that&apos;s expected for now: links tapped outside the app open
            the website. Opening them straight in the app needs a newer
            version of the app, which isn&apos;t out yet. To use the
            full-screen app, open YuKon3t from its icon on your home screen
            or in your app list. Links to YuKon3t pages that you tap inside
            the app already open in the app.
          </>
        ),
      },
      {
        id: "still-get-calls-phone-asleep",
        q: "Will I still get calls if my phone is asleep or locked?",
        a: (
          <>
            Yes — an incoming call rings and lights up your screen over the
            lock screen even while your phone is asleep or in a
            battery-saving/Doze state, the same as a regular phone call.
            Accept or decline right from that screen, or tap it to open the
            app. This needs notification permission for YuKon3t to be turned
            on (YuKon3t asks for it on Home, and Settings → Notifications in
            YuKon3t shows whether it&apos;s on) — if calls
            aren&apos;t waking your phone, check Settings → Apps → YuKon3t →
            Notifications. If you&apos;re signed in on more than one phone,
            answering or declining on one stops the ringing on the others,
            locked iPhones included.
          </>
        ),
      },
      {
        id: "shows-up-notification-phone",
        q: "What shows up as a notification on my phone?",
        a: (
          <>
            Incoming calls, missed calls (with the caller&apos;s name),
            messages (including replies to your story), likes, comments,
            shares, and reshares on your posts and Muse videos, connection
            requests, Circle invites, someone joining a Circle you created or
            co-admin, event reminders, someone starting a live stream with
            just you, a recurring collaboration session starting soon, and
            app-wide announcements about new features — these arrive as real
            phone notifications (Android and iPhone) even when the app isn&apos;t open, not
            just the bell icon inside the app. Tapping one (or a
            notification in the in-app list) opens exactly what it&apos;s
            about: the post, Muse, story, chat, event, Circle, live stream,
            collaboration, or Connections list (for a missed call, the
            caller&apos;s profile), even when the app was in the background
            or reloads onto a newer version as it opens. If that thing has
            since been deleted, or is in a private Circle you&apos;re no
            longer in, you get a not-found page instead. On Android, opening the app (from a
            notification, the launcher icon, or switching back from another
            app) automatically clears this app&apos;s notifications from your
            notification shade — a ringing or missed call is the one
            exception, since those stay until you actually deal with the
            call. On iPhone, and for notifications in a web browser, opening
            a chat or a story removes the notifications about that chat or
            story. The in-app notification list works differently: a
            notification there is marked as read when you open it from the
            list, tap its push notification, or open the thing it&apos;s
            about (the conversation, post, Muse, Circle, and so on). That
            includes reading a chat (its message notifications clear, and it
            stops counting on the Messages badge), watching a story (its
            &ldquo;new story&rdquo; notification clears wherever you watched
            it, the stories row on Home included), and opening your own story
            (the likes, comments and screenshot notices on it clear). The rest stay
            unread, and the red badge on the bell keeps counting them, until
            then or until you tap &ldquo;Mark all as read&rdquo;.
          </>
        ),
      },
      {
        id: "phone-notifications-only-in-app",
        q: "Why do I only see notifications inside the app, not on my phone?",
        a: (
          <>
            YuKon3t can only show notifications on your lock screen and as
            banners if you allow them. When you open Home (or, for a new
            account, when Muse first opens right after you set up your
            profile), YuKon3t asks once with a short explanation: tap Turn on notifications, then Allow
            on your phone&apos;s prompt. If you chose Not now, it asks again a
            few days later, and you can always turn them on yourself in
            Settings → Notifications, which also shows whether this phone or
            browser gets notifications.
            <br />
            <br />
            If you refused your phone&apos;s prompt, the phone blocks
            notifications for YuKon3t until you allow them in its settings:
            on iPhone, Settings → Notifications → YuKon3t → Allow
            Notifications (in YuKon3t, Settings → Notifications has a button
            that opens it); on Android, Settings → Apps → YuKon3t →
            Notifications. On Android, messages, calls, comments, likes and
            other activity pop up as a banner with sound, in the
            &ldquo;Messages and activity&rdquo; category, which you can
            change there too.
            <br />
            <br />
            Notifications reach your phone when YuKon3t is closed or in the
            background. While you&apos;re using the app, new activity shows
            in the app itself (on Android it doesn&apos;t drop down as a
            banner then). In a browser, turn them on in Settings →
            Notifications; on iPhone that works only from the YuKon3t app or
            once YuKon3t is added to your Home Screen.
          </>
        ),
      },
      {
        id: "turning-up-phones-volume-unmutes",
        q: "Turning up my phone's volume unmutes a video in my feed — is that supposed to happen?",
        a: (
          <>
            Yes, that&apos;s intentional. Feed videos share one sound
            setting for the whole app (tap the speaker icon on any video, or
            turn your phone&apos;s volume up) — unmuting applies to every
            video in your feed, including ones you scroll to afterward, the
            same way Instagram&apos;s feed works.
          </>
        ),
      },
    ],
  },
  {
    id: "posts-media",
    title: "Posts and media",
    items: [
      {
        id: "post",
        q: "What can I post?",
        a: (
          <>
            Text, photos, and videos from your device or camera, an image
            pulled from a URL, or an embedded YouTube/Vimeo link. Tap the
            camera/photo icons in the composer — each opens a small menu for
            device, camera, or link, so there&apos;s one button for photos
            and one for videos rather than a row of separate buttons. A short
            text-only post can also go on a colored background. You can also
            add one of YuKon3t&apos;s own music tracks, and put a video you
            upload in a colored frame.
          </>
        ),
      },
      {
        id: "post-colored-background",
        q: "Can I post text on a colored background?",
        a: (
          <>
            Yes. When a post is only text, tap the palette icon in the
            composer and pick a background: plain colors, gradients and a few
            multicolor mixes. The writing box turns into a preview of the
            post, with large centred text that gets smaller as you write
            more. A text post with a background can be up to 30,000
            characters (about 5,000 words), and the counter under it shows
            how many you have used. A long text stays easy to read: it is
            left-aligned like a page, and in the feed only its first part
            shows, with &ldquo;Show more&rdquo; opening the rest right there
            in the colored box (&ldquo;Show less&rdquo; folds it again). The
            post&apos;s own page always shows the whole text. Pick
            &ldquo;No background&rdquo; to go back to an ordinary post.
            <br />
            <br />
            The same colors can also frame a video you upload yourself: with
            the video attached, tap the palette icon and pick a frame. The
            whole video shows inside the frame, uncropped, at its own shape;
            the frame is drawn by the app, so your video file isn&apos;t
            changed, and the caption stays ordinary text with no limit of its
            own. A background or frame doesn&apos;t go on a photo, a link, a
            GIF, a linked (YouTube, TikTok&hellip;) video or event details:
            adding one of those takes it off (remove it and the background
            comes back). You can change or remove it later by editing the
            post. Every background is chosen so text stays easy to read in
            light and dark mode, and links in the text are underlined in the
            same color. The text is shown and can be reported exactly like
            any other post.
            <br />
            <br />
            Suggested backgrounds: as you write a text post, YuKon3t can suggest
            a background that fits it (for example a warm one for a birthday or
            a calm one for a quiet thought). It looks only at the words you
            type, on your device, and nothing is sent anywhere. For a short post
            (up to 220 characters) about a happy occasion (a birthday,
            congratulations, love, thanks, a good morning or good night), the
            background is added once you stop typing and leave the text box,
            never while you are typing, and it comes with a &ldquo;Remove
            background&rdquo; button that keeps it off for that post. Everything
            else gets a suggestion you can apply with one tap or decline with
            &ldquo;No thanks&rdquo;. Sensitive topics (for example death,
            illness, violence, or politics and elections) get no suggestion at
            all, and so do grief and loss (a funeral, &ldquo;rest in peace&rdquo;,
            &ldquo;we lost him&rdquo;); you can still pick a background yourself.
            If a text mixes moods or sounds negative or sad (&ldquo;not
            happy&rdquo;, &ldquo;goodbye, my love&rdquo;) you only see the
            suggestion and nothing is ever added by itself. The suggestion appears only once you leave the text box, never while you type. An automatic
            background is dropped if you add a photo, video, GIF, link or event,
            and it is not put back; anything you pick or remove yourself is
            never changed again for that post, and a post you already published
            is never touched. To turn this off, go to Settings, Suggested
            backgrounds. The same goes for the color of a text Story.
          </>
        ),
      },
      {
        id: "post-music",
        q: "Can I add music to a post?",
        a: (
          <>
            Yes, one of YuKon3t&apos;s own original tracks. Tap the music note
            in the composer, play a short preview of any track, and pick one
            (or &ldquo;No music&rdquo;). There are ten, each with its own
            mood, from calm to party. You can add music to a text post, to a
            photo or a set of photos (one track for the whole set), or to a
            video you upload; not to a link, a GIF, a linked video or an
            event. You can change or remove it later by editing the post.
            <br />
            <br />
            On a video the music replaces the video&apos;s own sound: the
            video plays muted and the music plays along with it, also in full
            screen. Because the video file itself still has its original
            sound, a video with music is shared as a link (not as a file) and
            can&apos;t be shared to your story or to Muse; a photo with music
            can still go to your story, as the photo.
            <br />
            <br />
            Music never starts by itself with sound: on a video it follows
            your sound setting for videos (the speaker button), and on a photo
            or text post it plays only when you tap its music button. Only one
            post plays at a time, and the music stops when you scroll past,
            leave the app or the screen, open a full-screen viewer or a call
            starts.
            <br />
            <br />
            The tracks are written and played by YuKon3t&apos;s own code on
            your device, so no audio file is downloaded or uploaded for them, and
            only the track&apos;s name is saved with your post.
          </>
        ),
      },
      {
        id: "which-video-formats-upload-everyone",
        q: "Which video formats can I upload, and can everyone watch them?",
        a: (
          <>
            MP4, WebM, and QuickTime (.mov — what an iPhone records) up to
            2GB. A .mov is re-encoded in the background to a standard MP4 so
            it plays in every browser, not just Safari; that usually takes a
            few minutes, and until it&apos;s done the original plays for
            anyone whose browser supports it. If a video can&apos;t be
            converted, the original stays as it is.
          </>
        ),
      },
      {
        id: "was-photo-video-rejected",
        q: "Is what I post checked before it appears? Why was my photo or video rejected?",
        a: (
          <>
            Content isn&apos;t checked before it appears: posts, comments,
            Stories, Muse videos, profiles and chats go up straight away. If
            someone reports something, our moderators review it against our{" "}
            <a href="/legal/guidelines" className="text-accent hover:underline">
              Community Guidelines
            </a>{" "}
            and can remove it. The one automatic check is for child sexual
            abuse material: photos, and one still frame of each video, are
            checked for sexual content involving minors when you upload them,
            and an upload that is flagged is rejected and deleted straight
            away, never kept. That check looks at pictures only, so it
            can&apos;t catch everything; please report anything that breaks
            our rules. Posts and videos held for review by the automatic
            checks we used before December 7, 2026 stay hidden until a
            moderator publishes or removes them. If an upload fails because of
            a problem on our side, the app says so, and you can simply try
            again.
          </>
        ),
      },
      {
        id: "photo-video-upload-failed",
        q: "My photo or video didn't upload. What should I do?",
        a: (
          <>
            If a post can&apos;t be sent, it goes back into the composer with
            your text, audience and attachments, a message saying what went
            wrong, and a <strong>Retry</strong> button. Retry redoes only
            what didn&apos;t finish: a photo or video that already uploaded
            isn&apos;t uploaded again, and if the post may already have gone
            through, retrying never posts it twice. If the message says the
            photo or video can&apos;t be read any more, choose it again and
            tap Post. In the Story composer, a photo or video that can&apos;t
            be posted gets its own message saying why and what to try (for
            example, a JPEG or PNG copy of a photo that won&apos;t open).
            iPhone screen recordings, .MP4 videos and HEIC photos are
            supported.
            <br />
            <br />
            When an upload fails, the app sends us a short technical note so
            we can find the cause: which step failed, the error code, the
            kind of file, its approximate size or length, and whether you
            were on Android, iPhone or the web. It never includes the file,
            its name or what&apos;s in it.
            <br />
            <br />
            With no signal you can still tap <strong>Share</strong> or{" "}
            <strong>Post</strong>: a Story, Muse, post, Circle post or Collab
            is saved on your device, shown as &ldquo;Sending&rdquo;, and sent
            automatically when you&apos;re back online, when you reopen the
            app or when you restart it. Only when something is really refused
            (for example too large, unreadable, or your sign-in expired) does
            a message appear with <strong>Retry</strong> and{" "}
            <strong>Discard</strong>. On the web, on iPhone and in older
            versions of the app, the app has to stay open: nothing is sent
            while it is closed. In the Android app from version 1.31, it
            keeps sending in the background (see &ldquo;Does a post keep
            sending after I close the app?&rdquo;). A saved post that
            hasn&apos;t gone out
            after 7 days is discarded. A saved post isn&apos;t published until it
            is sent. The saved copy lives in your app&apos;s or
            browser&apos;s storage; attached files may already have been
            uploaded to our storage, but they don&apos;t appear anywhere
            until the post is created. If you clear the app&apos;s or
            browser&apos;s data, the saved copy is lost.
          </>
        ),
      },
      {
        id: "post-keeps-sending-background",
        q: "Does a post keep sending after I close the app?",
        a: (
          <>
            In the YuKon3t app for Android, from version 1.31, yes. A Story,
            Muse, post, Circle post, Collab or something shared in from
            another app that is waiting to send keeps sending after you swipe
            the app away. While it sends, Android shows a notification,
            &ldquo;Sending your post: Your post keeps sending in the
            background&rdquo;, and then &ldquo;Post sent&rdquo;. Android
            requires this notification for anything sent in the background.
            If sending fails, Android shows &ldquo;Couldn&apos;t send your
            post: Open YuKon3t to see what to do.&rdquo;
            <br />
            <br />
            It stops if you use <strong>Force stop</strong> in Android&apos;s
            settings; the post then waits until you open the app again. If it
            still can&apos;t be sent after about 12 to 36 hours (for example,
            because you stay offline), it goes back to waiting and is sent the
            next time you open the app. On
            iPhone, on the web and in older versions of the app, a post
            waiting to send only goes out while YuKon3t is open.
            <br />
            <br />
            Files waiting to send stay in the app&apos;s private storage on
            your phone until they are sent, cancelled or expire. To send while
            the app is closed, the app keeps a limited, short-lived sending
            permission that can only be used to create posts. We withdraw it
            when you sign out, change or reset your password, or your account
            is deactivated or suspended.
          </>
        ),
      },
      {
        id: "delete-post-report-someone-elses",
        q: "How do I delete a post or a comment, or report someone else's post?",
        a: (
          <>
            Open the &ldquo;⋯&rdquo; menu on any post for delete (your own
            posts) or report (anyone&apos;s). Reports go to our moderation
            queue and are reviewed with a stated reason either way.
            Deleting a comment or a reply, on a post, a Muse or a Story,
            always asks you to confirm first (&ldquo;Delete this
            comment?&rdquo;), and says when its replies will be deleted
            with it. Cancel is the default, and nothing is deleted until you
            tap Delete. That includes comments you remove from under your
            own post or Muse.
          </>
        ),
      },
      {
        id: "share-post",
        q: "How do I share a post?",
        a: (
          <>
            Tap the share icon on any post for a menu: copy the link, share
            via your device&apos;s own share sheet, add it to your own Story,
            share it to Muse (video posts up to 5 minutes only), send it
            straight to a friend as a message, or share it into a Circle.
            Device sharing attaches the actual photo or video where
            possible (not just a bare link), stamped with a small yukon3t
            logo, so apps like WhatsApp or Messages show the real post
            branded back to where it came from. A video that is a copy of a
            Muse (reshared to Home, or a Story reposted to the feed) is never
            attached as its original file: only as the marked copy when you
            could download that Muse, otherwise as a link. That applies only
            while the original is still there. In &ldquo;Send to a
            friend&rdquo; you can tick up to 5 chats and send to all of them
            at once; the same works when sharing a Muse, a Story, or
            something shared in from another app. Secret chats aren&apos;t on
            that list: a share never goes into a secret chat, because it
            can&apos;t be encrypted on your phone. The share icon only shows
            on posts shared with Everyone: a Friends-only or Private post
            can&apos;t be reposted, added to someone else&apos;s Story, or
            shared to Muse or a Circle.
          </>
        ),
      },
      {
        id: "share-photo-video-from-another",
        q: "Can I share a photo or video from another app (Instagram, TikTok, WhatsApp, etc.) straight into YuKon3t?",
        a: (
          <>
            Yes — from that app&apos;s own share sheet (your gallery, or right
            after taking a screenshot), choose YuKon3t as the target. A small
            dialog opens right away with a preview and an optional caption,
            and lets you add it to your Story, post it to Muse, post it to
            your Home feed, post it in one of your Circles, or send it to up
            to 5 chats — pick one and it publishes immediately (after passing
            the same automatic content check and the same rules as posting
            from inside the app), no extra taps or navigating to the composer
            separately. Several photos or screenshots at once become one
            album on Home or in a Circle, and one message per photo in a
            chat. The Circle list only shows Circles and channels you&apos;re
            allowed to post in; a Circle&apos;s owner and co-admins also see
            its private channels there. This works best when the other app hands
            over the real photo or video file — some apps&apos; share action
            only sends a link to their own post instead (that&apos;s a
            choice each app makes, not something YuKon3t controls; Instagram
            and TikTok, among others, generally only do this for a handful
            of their own partner apps). When that happens and the link is
            from a recognized video platform (YouTube, Vimeo, TikTok,
            Instagram, Facebook, Dailymotion), YuKon3t still offers Story,
            Muse, and Feed — the actual video plays right there, the same
            way pasting one of those links directly into the Feed composer
            already works, just moderated by that platform rather than
            YuKon3t itself. For any other link, YuKon3t tells you so and you
            can still send it to a friend from the same dialog. This works in
            the Android app and on iPhone (YuKon3t 1.2 or later) for photos,
            screenshots, videos and links. On Android the dialog opens
            straight away. On iPhone, after you pick YuKon3t in the share
            sheet it saves what you shared and shows &ldquo;Saved. Open
            YuKon3t to choose where to share it.&rdquo; Open YuKon3t and the
            same dialog appears, where you choose where it goes: your Home
            Feed, a Circle you belong to (the channels you can post in), a
            message to a friend, or your Story or Muse.
          </>
        ),
      },
      {
        id: "react-post-something-other-than",
        q: "Can I react to a post with something other than a heart?",
        a: (
          <>
            Yes — the smiley icon next to the heart on any post (or a
            message) opens a quick row of common reactions first, plus a
            &ldquo;+&rdquo; for the full emoji picker if you want something
            else. Picking the same emoji again removes it, and picking a
            different one swaps it. This is separate from the heart/Like
            button, so you can Like a post and add an emoji reaction at the
            same time. The full picker (in posts, comments, and chats)
            understands informal and non-English search terms too — typing
            &ldquo;pray,&rdquo;
            &ldquo;amen&rdquo;/&ldquo;ameen&rdquo;/&ldquo;aameen,&rdquo; or
            &ldquo;sad&rdquo; surfaces a small &ldquo;Suggested&rdquo; row of
            relevant emoji above the regular search results.
          </>
        ),
      },
      {
        id: "change-emoji-look-throughout-app",
        q: "Can I change how emoji look throughout the app?",
        a: (
          <>
            Yes — under Settings → Emoji style, pick between native, Apple,
            Google, Facebook, or Twitter/X rendering. Whatever you pick
            applies everywhere emoji show up: reactions, the picker, and
            messages.
          </>
        ),
      },
      {
        id: "send-gif",
        q: "Can I send a GIF?",
        a: (
          <>
            Yes — the GIF button (next to the emoji button) in the post
            composer, a chat, or a comment box opens a search. Pick one to
            attach it, the same way you&apos;d attach a photo.
          </>
        ),
      },
      {
        id: "videos-feed-play-automatically-no",
        q: "Why do videos in my feed play automatically with no sound?",
        a: (
          <>
            Feed videos autoplay muted as you scroll to them, and pause once
            you scroll past — tap the speaker icon on the video to unmute
            (see &ldquo;Turning up my phone&apos;s volume unmutes a
            video&rdquo; above), or tap the video itself to pause/resume. On
            Home, tapping a short video (up to 5 minutes) opens it full-screen
            in Muse instead, with sound: keep scrolling for more Muses, and
            close it or go back to land on the same spot in your feed. The
            play button on the video still pauses it in place. Tapping a
            name or a link in that full-screen view closes it first and then
            opens the page, so going back from there returns you to your
            feed.
          </>
        ),
      },
      {
        id: "zoom-back-out-photo-without",
        q: "How do I zoom back out of a photo without closing the viewer?",
        a: (
          <>
            Tap the zoomed-in photo once (a plain tap, not double-tap) to
            snap it back to its original size — double-tap still zooms in
            and out the same way it always has, this just adds a faster way
            back to normal size without leaving the viewer.
          </>
        ),
      },
      {
        id: "dictate-post",
        q: "Can I dictate a post instead of typing it?",
        a: (
          <>
            Yes — tap the microphone icon in the post composer (or a chat
            message box) to record a short voice clip; it&apos;s transcribed
            and dropped into the text box for you to review and edit before
            posting or sending. This is separate from the round mic/send
            button in a chat, which instead sends the recording itself as a
            voice note — the dictation mic sits next to the emoji button and
            always produces editable text. Speak in your own language:
            Spanish, French, Portuguese, Arabic and many others are
            recognised automatically, whatever language the app is shown in.
          </>
        ),
      },
      {
        id: "difference-between-connect-subscribe",
        q: "What's the difference between Connect and Subscribe?",
        a: (
          <>
            <strong>Connect</strong> is the existing mutual friend request —
            you pick why you want to connect (friendship, cultural exchange,
            professional, community, or travel tips), the other person has to
            accept, and it unlocks messaging and calls between you.{" "}
            <strong>Subscribe</strong> is one-directional and needs no
            approval — subscribing to someone means you get notified whenever
            they post, add a story, repost something, go live, RSVP to an
            event, upload a Muse, start a collaboration, or join/create a
            Circle. You can subscribe to someone
            without being connected to them, and vice versa — except that
            accepting a connection request automatically subscribes both of
            you to each other, so you don&apos;t have to also separately
            subscribe to someone you&apos;re already connected with. You can
            still unsubscribe afterward without affecting the connection
            itself. Both icons sit next to the share icon on every post you
            see — Home, a Circle&apos;s feed, search results, and Collab
            Board postings. Posts in a public Circle notify your subscribers
            and connections like any public post; posts in a private Circle
            are members-only, so they don&apos;t notify anyone outside it and
            can&apos;t be reposted or shared out.
          </>
        ),
      },
      {
        id: "see-who-im-subscribed-whos",
        q: "How do I see who I'm subscribed to, or who's subscribed to me?",
        a: (
          <>
            Open anyone&apos;s profile — yours included — and tap the
            &ldquo;Subscribers&rdquo; or &ldquo;Subscribing&rdquo; count near
            their name for the full list. You can subscribe or unsubscribe to
            anyone directly from those lists, not just from a post.
          </>
        ),
      },
      {
        id: "people-you-may-know-discover",
        q: "What's \"People you may know\" on Discover?",
        a: (
          <>
            A row of suggestions near the top of Discover, ranked by mutual
            connections — people you&apos;re not connected to yet who share
            connections with you, with a count of how many. It&apos;s
            suggestion-only: showing up there doesn&apos;t notify anyone or
            do anything on its own, it&apos;s just a faster way to find
            people you likely already know than filtering the full Discover
            list. It only appears once you have at least one connection.
          </>
        ),
      },
      {
        id: "long-post-get-cut-off",
        q: "Why does a long post get cut off with a \"Show more\" link?",
        a: (
          <>
            Posts past a certain length are truncated in feeds so a single
            long post doesn&apos;t push everything else down the page — tap
            &ldquo;Show more&rdquo; to read the rest in place, and &ldquo;Show
            less&rdquo; to collapse it again. This applies wherever posts are
            listed, and to a repost&apos;s own caption too. There&apos;s no
            meaningful limit on how long a post itself can be — write as much
            as you need, and readers can always expand it. The exception is a
            post on a colored background: it can be up to 30,000 characters
            (about 5,000 words) and is cut the same way, keeping its colors
            &mdash; its &ldquo;Show more&rdquo; opens the rest inside the
            colored box. A post&apos;s own page always shows the whole text.
          </>
        ),
      },
      {
        id: "got-message-saying-new-version",
        q: "I got a message saying \"A new version of the app is available — refresh the page to continue\" while posting.",
        a: (
          <>
            This shows up if your tab had been open since before we shipped
            an update — it&apos;s not a connection problem, just a stale page.
            Refresh the page and try again; nothing you were about to post
            gets lost from retrying.
          </>
        ),
      },
      {
        id: "new-version-available-banner",
        q: "What does \"New version available. Tap to reload.\" mean?",
        a: (
          <>
            We updated YuKon3t after this page was opened, so some things
            (sending, liking, calls) may not work on it until it reloads.
            Usually the app moves onto the new version by itself when you come
            back to it. When that would interrupt you (you&apos;re typing,
            you&apos;ve added a photo or video, something is still sending, or
            you&apos;re in a call or live stream), it shows this small banner
            under the top bar instead, and you choose when.
            <br />
            <br />
            Tap it to reload. Text you were typing in a chat, in a new post on
            your profile or in a Circle, or in the comment box on a post&apos;s
            own page is put back after the reload, as long as that text is all
            you had entered there (no background, music, changed audience,
            reply or attachment). It is kept only in that browser tab or app,
            only for your account, for at most 10 minutes, and is never sent to
            us. Anything else that would be lost, such as a photo, video or
            recording you added but haven&apos;t sent yet, a comment or reply
            you were writing under a post in a feed, or text in another form,
            the banner names and asks about first. While something is still
            sending it waits until that&apos;s done, and during a call or live
            stream it never reloads: it tells you to reload after it ends.
            <br />
            <br />
            If a call comes in while the app is out of date, the app may not be
            able to show it. It reloads by itself if you aren&apos;t in the
            middle of anything, and the call keeps ringing so you can answer it
            after the reload; otherwise the banner says calls can&apos;t connect
            until you reload. If you tap Accept or Decline (in the app or on
            your phone&apos;s call screen) and the app can&apos;t send it, it
            reloads by itself when nothing would be lost and then answers or
            declines that same call, as long as it is still ringing. If
            reloading would interrupt something, the banner says calls
            can&apos;t connect until you reload, and it&apos;s up to you.
          </>
        ),
      },
      {
        id: "there-way-see-older-posts",
        q: "Is there a way to see older posts on a profile, in a Circle, or in search results?",
        a: (
          <>
            Yes — everywhere on YuKon3t, older items load in automatically as
            you scroll, whether that&apos;s <strong>Home</strong>, a
            profile&apos;s posts, a Circle&apos;s channel feed, search
            results, Connections, or the subscribers/subscribing lists.
            Nothing to tap. (Home separately adds brand-new posts to the top
            automatically, usually within a few seconds of them being posted
            — that&apos;s different from loading further back in the feed.)
          </>
        ),
      },
    ],
  },
  {
    id: "going-live",
    title: "Going Live",
    items: [
      {
        id: "start-join-live-stream",
        q: "How do I start or join a live stream?",
        a: (
          <>
            Tap &ldquo;Go Live&rdquo; above the Home feed, give it a title,
            and choose who can watch: <strong>Everyone</strong> or one of
            your Circles or sub-circles. A stream for Everyone or a public
            Circle shows up two ways on Home while it&apos;s going: a quick
            avatar in the &ldquo;Live now&rdquo; strip, and a full card
            further down the feed itself playing the stream live, with the
            host, a live viewer count, and Watch / Join as guest / Join as
            co-host buttons — tapping any of them takes you straight into the
            stream with that choice already made, no extra screen in
            between. The video in that card only starts once you&apos;ve
            actually scrolled to it, so simply passing it on your way down
            the feed doesn&apos;t count you as a viewer — pausing on it does.
            When several people are live at once, one card plays at a time:
            the one you most recently stopped on. The others wait until you
            reach them. A Circle&apos;s own streams also appear in a &ldquo;Live
            now&rdquo; section at the top of that Circle&apos;s page.
          </>
        ),
      },
      {
        id: "who-see-live-stream-start",
        q: "Who can see a live stream I start for a Circle?",
        a: (
          <>
            It depends on the Circle&apos;s privacy. A stream for a{" "}
            <strong>public</strong> Circle (or for Everyone) shows in the
            Home &ldquo;Live now&rdquo; strip and anyone can watch. A stream
            for a <strong>private</strong> Circle or sub-circle is seen only
            by that Circle&apos;s members: it never appears on Home or
            anywhere else in the app, and its page, chat, and recordings are
            closed to non-members — even with the link. Either way, picking
            a Circle or sub-circle as &ldquo;who can watch&rdquo; scopes who
            gets <em>notified</em> too: every member of that Circle or
            sub-circle gets a notification as soon as the stream starts,
            whether it&apos;s the owner or any other member who starts it —
            not your wider subscriber base, even for a public Circle. A
            stream started for <strong>Everyone</strong> is instead announced
            to your own subscribers, the same as any other public post.
            Members also find a Circle&apos;s stream in the &ldquo;Live
            now&rdquo; section on the Circle&apos;s own page.
          </>
        ),
      },
      {
        id: "start-live-stream-just-one",
        q: "Can I start a live stream with just one specific person?",
        a: (
          <>
            Yes — pick their name under &ldquo;A specific person&rdquo; in
            the &ldquo;who can watch&rdquo; list when you start a stream
            (only people you&apos;re connected with show up there). That
            stream is private between the two of you: it never appears on
            Home, a Circle page, or anywhere else, and only they (besides
            you) can see or join it — not your subscribers, not your other
            connections. They get a notification the moment it starts, same
            as a call.
          </>
        ),
      },
      {
        id: "live-only-people-i-pick",
        q: "Can I go live just for the people I pick?",
        a: (
          <>
            Yes. Pick the people under &ldquo;Go live with&rdquo; (up to 10).
            As soon as you pick someone, &ldquo;Who can watch&rdquo; switches
            to <strong>Only the people I selected</strong> by default. The
            live then shows on Home only for those people (and you), they get
            a notification in their language, and nobody else can find it,
            open it or join it, even with the link. Your subscribers
            aren&apos;t told.
            <br />
            <br />
            If you&apos;d rather anyone could watch, switch &ldquo;Who can
            watch&rdquo; back to Everyone (or pick a Circle): the people you
            picked are then simply invited on stage. Removing everyone you
            picked switches it back to Everyone.
            <br />
            <br />
            During the live, the host and co-hosts can invite more people, and
            each person invited can then watch too (up to 50 people in all).
            Cancelling an invite someone hasn&apos;t accepted yet takes their
            access away; someone already on stage stays until they leave.
            Saying &ldquo;Not now&rdquo; to the stage, or letting the invite
            expire, doesn&apos;t: they can still watch. &ldquo;Record &amp;
            Post&rdquo; isn&apos;t offered for these lives. If none of the
            people you picked can be invited, the live doesn&apos;t start and
            you&apos;re told so; if only some can, it starts and tells you how
            many couldn&apos;t be invited. Someone whose invite you cancel sees
            that the live is no longer available to them.
          </>
        ),
      },
      {
        id: "difference-between-watching-joining-guest",
        q: "What's the difference between watching, joining as a guest, and joining as a co-host?",
        a: (
          <>
            <strong>Watching</strong> is read-only — no camera or mic access.{" "}
            <strong>Guest</strong> and <strong>co-host</strong> both put your
            camera and mic on the stage in a split-screen view alongside the
            host (co-host is meant for someone helping present, guest for
            someone dropping in briefly, but they work the same way). There
            are 10 stage spots total, shared between guests and co-hosts, on
            top of the host. A live also has a limit on how many people can
            watch at once: if it&apos;s full, you&apos;ll see a message
            saying so, and you can try again shortly. You watch one live at a
            time: starting to watch another one leaves the one you were
            watching. With up to 4 people on stage besides the host, video
            is at full quality; with more, the tiles get smaller and video
            quality steps down automatically so everything stays smooth.
          </>
        ),
      },
      {
        id: "invite-people-on-stage-live",
        q: "Can I invite other people to go live with me?",
        a: (
          <>
            Yes. When you tap &ldquo;Go Live&rdquo;, &ldquo;Go live
            with&rdquo; lets you search people by name or @username and pick
            up to 10; each shows as a chip you can remove before you start.
            During the live, the host and co-hosts (nobody else) can invite
            more people with the &ldquo;Invite people&rdquo; button.
            <br />
            <br />
            The search only shows your connections and people who appear in
            people search, never anyone you&apos;ve blocked or who has blocked
            you, and an invite never widens who can watch: for a private
            Circle&apos;s live you can only invite its members, and for a live
            with one specific person, only that person. A live for
            &ldquo;Only the people I selected&rdquo; is the exception: there,
            inviting someone is exactly what lets them watch.
            <br />
            <br />
            Each person you invite gets a notification in their language and,
            when they open the live, can choose &ldquo;Join on stage&rdquo; or
            &ldquo;Not now&rdquo;. Accepting puts them straight on stage as a
            guest, with no further approval, as long as there&apos;s a spot
            (up to 10 besides the host). Invites expire after 15 minutes or
            when the live ends, and the host or a co-host can cancel them.
            Someone who says &ldquo;Not now&rdquo; can&apos;t be invited to
            that live again; the same person can be invited at most twice per
            live, and there&apos;s a limit on invites per hour.
          </>
        ),
      },
      {
        id: "host-mute-guest-co-host",
        q: "Can the host mute a guest or co-host?",
        a: (
          <>
            Yes — the host can tap the mic icon on any guest or co-host&apos;s
            own video tile to mute or unmute their microphone for everyone
            watching, not just locally. This control is host-only (a
            co-host doesn&apos;t get it, even though they share the host&apos;s
            broadcasting permissions otherwise) and never appears on your
            own tile. A muted guest or co-host can still unmute themselves if
            they want to speak again — this is meant for quickly handling
            background noise or crosstalk, not a hard lock.
          </>
        ),
      },
      {
        id: "record-go-live-stream-take",
        q: "Can I record a Go Live stream, or take a screenshot?",
        a: (
          <>
            The host and any co-hosts can tap &ldquo;Record&rdquo; to start a
            cloud recording — once stopped, it shows up in a Recordings list
            on the stream with a download link. Anyone in the stream can tap
            &ldquo;Screenshot&rdquo; to save a frame; your browser will ask
            you to confirm what to capture, since that&apos;s how a
            screenshot of live video works across browsers.
          </>
        ),
      },
      {
        id: "recording-stream-posted-automatically",
        q: "Can a recording of my stream be posted automatically?",
        a: (
          <>
            Yes — as the host, tap &ldquo;Record &amp; Post&rdquo; (the record
            button with the little home icon on it) instead of plain
            &ldquo;Record&rdquo;, and that recording is posted for you once
            it finishes processing: to the Home Feed for an
            &ldquo;Everyone&rdquo; stream, or into the same Circle if you
            scoped the stream to one. There&apos;s nothing to upload
            afterwards. It isn&apos;t instant: processing can take a few
            minutes. A still frame of the recording gets the same automatic
            check for child sexual abuse material as any video you post; if
            it is flagged, we tell you instead of posting it. Which button you tapped is fixed for that recording,
            so start a new one if you change your mind. This option
            isn&apos;t offered for a stream you started with one specific
            person — that stream is private between the two of you, and a
            post has no equivalent setting. The same goes for a live for
            &ldquo;Only the people I selected&rdquo;.
          </>
        ),
      },
      {
        id: "did-live-stream-end-its",
        q: "Why did my live stream end on its own?",
        a: (
          <>
            A stream ends itself automatically once the host and any
            co-hosts have all been away for 30 minutes straight (no one with
            hosting privileges still active in it) — this is a cleanup
            measure so an abandoned stream doesn&apos;t sit &ldquo;live&rdquo;
            indefinitely. A brand-new stream always gets a 30-minute grace
            period regardless, so it&apos;s never ended before anyone&apos;s
            had a real chance to join.
          </>
        ),
      },
      {
        id: "people-comment-during-live-stream",
        q: "Can people comment during a live stream?",
        a: (
          <>
            Yes — a &ldquo;Write something...&rdquo; box sits over the
            stream itself; anyone watching can type a comment and everyone
            else sees it scroll in above it in real time.
          </>
        ),
      },
      {
        id: "keep-using-app-during-call",
        q: "Can I keep using the app during a call or a Go Live stream?",
        a: (
          <>
            Yes — tap the minimize icon (top-right on a call, bottom-right on
            a live stream) to shrink it to a small video widget docked in the
            corner while you browse anywhere else in the app. The call or
            stream keeps running the whole time; tap the widget&apos;s
            expand icon to bring it back full-screen, or its hang-up icon to
            end it without expanding first.
            <br />
            <br />
            When a call rings or is under way, anything playing in the app
            (videos, Muse, Stories, voice and video messages) pauses and
            nothing starts on its own; whatever was playing carries on once
            the call ends, is declined or is missed. Embedded YouTube, TikTok
            and other players can only be stopped, so they start again from
            the beginning.
          </>
        ),
      },
    ],
  },
  {
    id: "stories",
    title: "Stories",
    items: [
      {
        id: "story",
        q: "What's a Story?",
        a: (
          <>
            A photo, short video (up to 2 minutes), or typed/pasted text on
            your profile that disappears automatically after 24 hours. Tap
            the &ldquo;+&rdquo; on your own profile picture (&ldquo;Your
            story&rdquo; on Home, or on your profile) and choose
            &ldquo;Story&rdquo; to add one — the same &ldquo;+&rdquo; also
            offers &ldquo;Feed post&rdquo; and &ldquo;Muse&rdquo;. Anyone
            who can see your profile can view your Story while it&apos;s
            active. In the Story composer, &ldquo;Upload from device&rdquo;
            lets you pick a photo or a video, including an iPhone screen
            recording.
          </>
        ),
      },
      {
        id: "post-text-only-story",
        q: "Can I post a text-only Story?",
        a: (
          <>
            Yes — when adding a Story, switch to the &ldquo;Text&rdquo; tab
            instead of picking a photo or video. Type or paste whatever you
            want to say, choose a background color, and post — it becomes an
            image behind the scenes, so it works exactly like any other
            Story (24-hour expiry, reactions, replies, comments).
            A text Story can be up to 2,000 characters. If it&apos;s long, the image
            shows just the beginning and the full text appears below it with a
            &ldquo;Show more&rdquo; button. To post several text Stories at once,
            tap &ldquo;Add another&rdquo; (up to 10); each one is shared as its own
            Story, in the order you made them.
          </>
        ),
      },
      {
        id: "post-more-than-one-story",
        q: "Can I post more than one Story in the same day?",
        a: (
          <>
            Yes — the small &ldquo;+&rdquo; badge on your own story ring
            (both on Home and your profile) is always there: tap it and
            choose &ldquo;Story&rdquo; to keep adding more without limit.
            Once you have an active Story, tapping the ring itself opens
            your existing stack.
          </>
        ),
      },
      {
        id: "move-between-different-peoples-stories",
        q: "How do I move between different people's Stories?",
        a: (
          <>
            While viewing a Story, tap the right side of the screen to
            advance through that same person&apos;s own Stories, or the left
            side to go back through them. To jump to a different
            person&apos;s Stories entirely, swipe left (next person) or right
            (previous person) anywhere on the screen — swiping always moves
            between people, regardless of which of their Stories you&apos;re
            currently on.
          </>
        ),
      },
      {
        id: "close-story",
        q: "How do I close a Story?",
        a: (
          <>
            Tap the X at the top of any Story, or swipe down on it (a quick
            flick is enough). On Android, the Back button or back gesture
            closes it too, and on a computer so does Esc. If something is
            open on top of the Story (the comments, the list of who viewed
            it, the delete confirmation, the Share sheet or the emoji
            picker), Back or Esc closes that first and leaves the Story
            open. Tapping the person&apos;s name or a link inside a Story
            closes it and opens that page; going back from there returns you
            to where you were before you opened the Story. After the last
            Story, the viewer closes by itself.
          </>
        ),
      },
      {
        id: "video-story-wont-play",
        q: "What if a video Story doesn't start playing?",
        a: (
          <>
            A video Story starts by itself wherever it comes in the row,
            first or after other Stories. If it stops or doesn&apos;t get
            going (a slow connection, for example), the app tries again on
            its own; if it still hasn&apos;t started after a few seconds,
            you&apos;ll see &ldquo;Tap to play&rdquo; in the middle of the
            Story. If your phone or browser only lets the video play without
            sound, it plays muted with &ldquo;Tap for sound&rdquo; at the
            top. A video your device can&apos;t play at all says so and moves
            on to the next Story after a few seconds. You can always tap the
            right side of the screen to skip ahead.
          </>
        ),
      },
      {
        id: "people-react-reply-comment-story",
        q: "Can people react, reply, or comment on my Story?",
        a: (
          <>
            Yes, all three, and they&apos;re different things:{" "}
            <strong>reacting</strong> is a quick emoji (you&apos;ll see who
            reacted when you open your own Story); <strong>replying</strong>{" "}
            sends a private direct message and only works between people
            who are already connected, same as regular messaging;{" "}
            <strong>commenting</strong> posts a public comment anyone
            viewing the Story can see, visible from the comment icon next to
            the reactions, and you get notified when someone comments on
            yours. There&apos;s also a <strong>Share</strong> icon next to
            comments on any Story — anyone who can see the Story can tap it
            to forward it into one of their own DMs or group chats, not just
            the person who posted it. The recipient sees the actual Story in
            chat and can tap it to open it full-screen, the same view as the
            Story tray, rather than just a text message about it. People you
            share a Story with are notified, like for a normal message. The
            same Share sheet can also post a copy of the Story to your feed,
            to Muse or to one of your Circles (see the next questions).
          </>
        ),
      },
      {
        id: "like-story",
        q: "Can I like a Story, and who sees it?",
        a: (
          <>
            Yes. Tap the heart next to the reply box on anyone&apos;s Story
            to like it; tap it again to unlike it. Only the person who posted
            the Story can see how many likes it has and who liked it: when
            you open your own Story, the heart next to the view count shows
            how many, and the list of who viewed it marks everyone who liked
            it with a heart. There&apos;s no heart to tap on your own Story.
            Nobody else can see the count or who liked it, and nobody sees
            your like either. The person gets one notification the first
            time you like a Story (liking it again later doesn&apos;t send
            another). You can only like a Story you&apos;re able to see, and
            likes disappear with the Story after 24 hours. Liking is separate
            from reacting with an emoji.
          </>
        ),
      },
      {
        id: "post-story-feed-muse-circle",
        q: "Can I post a Story to my feed, Muse or a Circle?",
        a: (
          <>
            Yes. Tap the Share icon on a Story you can see and choose{" "}
            <strong>Post to my feed</strong>, <strong>Post to Muse</strong>{" "}
            or <strong>Post to a Circle</strong> (then pick one of your
            Circles). It works for your own Stories and for other
            people&apos;s, unless the person who posted the Story has turned
            reposting off. It posts a copy of the Story&apos;s photo, video or
            embedded video with its caption. A copy of someone else&apos;s
            Story starts with a &ldquo;Story by&rdquo; credit naming them, and
            they get a notification that you reposted it. Muse only takes
            videos and embedded videos, not photos. On your feed, the copy
            gets the narrower of your profile&apos;s audience and the original
            poster&apos;s: if either of you shows posts to connections only,
            so does the copy. Someone else&apos;s Story can go to Muse or a
            Circle only if their profile is public. A video copy goes through
            the same automatic video check as any new video; on Muse, a video
            longer than about a minute appears once that check is done.
            Posting the same Story to the same place again doesn&apos;t make a
            second copy. Every kind of Story (a photo, a video with its own
            sound, or an embedded video) can be sent to chats, your feed and
            your Circles; there are no audio-only Stories. A video whose
            length can&apos;t be read, even from the file itself (rare, for
            example some WebM recordings), still goes to chats, your feed and
            your Circles, but not to Muse, and the Share sheet says so. Muse
            also doesn&apos;t take a video longer than 5 minutes. A Story
            made from a Muse with an added sound track keeps that track, and
            so does its copy on Muse; a copy on your feed or in a Circle
            plays the video&apos;s original sound instead (posts have no
            separate sound track), and the Share sheet says so.
          </>
        ),
      },
      {
        id: "reposted-story-disappear",
        q: "Does a reposted Story disappear after 24 hours?",
        a: (
          <>
            No. The Story itself still disappears after 24 hours, but a copy
            posted to a feed, Muse or a Circle is an ordinary post or Muse and
            stays until the person who posted the copy deletes it. If it was
            your Story, you can&apos;t delete someone else&apos;s copy, but you
            can report it like any post or Muse. Turning reposting off stops
            new copies; it doesn&apos;t remove copies already made.
          </>
        ),
      },
      {
        id: "stop-people-reposting-stories",
        q: "How do I stop people from reposting my Stories?",
        a: (
          <>
            Go to Settings, open Privacy, untick &ldquo;Allow others to repost
            my Stories&rdquo; and tap &ldquo;Save privacy settings&rdquo;. It&apos;s
            on by default. While
            it&apos;s off, nobody else can post your Stories to their feed,
            Muse or a Circle; you still can, and people who can see your
            Story can still send it to their chats. It doesn&apos;t remove
            copies made before you turned it off.
          </>
        ),
      },
    ],
  },
  {
    id: "muse",
    title: "Muse",
    items: [
      {
        id: "muse-2",
        q: "What's Muse?",
        a: (
          <>
            A dedicated tab for short, funny, creative videos — full-screen,
            one at a time, scroll down for the next and up for the previous
            (an ordinary scrolling feed, not a swipe gesture). Unlike a
            Story, a Muse doesn&apos;t expire after 24 hours, and unlike your
            Home feed it&apos;s not limited to people you&apos;re connected
            to — every Muse is visible to everyone on YuKon3t, a discovery
            feed rather than a connections-only one.
          </>
        ),
      },
      {
        id: "post-muse",
        q: "How do I post a Muse?",
        a: (
          <>
            Open your own profile and tap &ldquo;Post a Muse,&rdquo; or tap
            the &ldquo;+&rdquo; on your own profile picture (on Home or your
            profile) and choose &ldquo;Muse.&rdquo; Choose a
            video (up to 5 minutes), optionally add a caption, and post —
            that&apos;s it, no extra screens. You can also choose &ldquo;Custom audio&rdquo;
            before posting to attach a separate sound file that entirely
            replaces the video&apos;s own audio (TikTok&apos;s &ldquo;add
            sound&rdquo; idea) — pick &ldquo;Original sound&rdquo; (the
            default) to keep the video&apos;s own audio instead.
          </>
        ),
      },
      {
        id: "delete-muse-after-ive-posted",
        q: "Can I delete a Muse after I've posted it?",
        a: (
          <>
            Yes — open the Muse on the /muse feed and tap the trash icon near
            the top (only visible on your own Muse), then tap it again to
            confirm. It&apos;s removed immediately and permanently, for you
            and everyone else.
          </>
        ),
      },
      {
        id: "share-reshare-follow-muse",
        q: "Can I share, reshare, or follow on Muse?",
        a: (
          <>
            Yes, all three sit alongside the comment and like buttons on
            each Muse. The share icon opens a sheet: share it to your{" "}
            <strong>Home</strong>, add it to your <strong>Story</strong>{" "}
            (for Muses up to 2 minutes), send it to a friend or group, use
            your device&apos;s share sheet, or copy the link. Home, Story
            and friends send the actual video, not just a link. The
            device&apos;s share sheet attaches the video, with a small
            yukon3t mark baked in, when you could download that Muse (see
            &ldquo;Can I download a Muse?&rdquo;); otherwise it shares the
            link. The reshare icon (a circular arrow) is a
            one-tap way to put the video on your Home — it credits the
            creator, notifies them, and tapping it again takes it back off.
            &ldquo;Subscribe&rdquo; next to the creator&apos;s name follows
            them so you hear about their future posts. None of these require
            being connected to the creator first, same as liking or
            commenting. If a Muse uses an added sound track, a Story made
            from it keeps that sound track.
          </>
        ),
      },
      {
        id: "download-muse",
        q: "Can I download a Muse?",
        a: (
          <>
            Yes, if it&apos;s a video uploaded to Muse and its creator allows
            it: tap the share icon on the Muse, then &ldquo;Download.&rdquo;
            The saved video has a small yukon3t mark baked into it. While
            that copy is being made the button says &ldquo;Preparing…&rdquo;;
            it usually takes seconds, but a longer video can take up to a
            minute, and if it isn&apos;t ready by then you&apos;re asked to try
            again a little later. In the app the video is saved to Photos on
            iPhone or to a YuKon3t album in your gallery on Android (if
            YuKon3t isn&apos;t allowed to save photos, allow it in your
            phone&apos;s settings); in a browser it goes to your downloads.
            The same marked copy is what the device&apos;s share sheet
            attaches.
            <br />
            <br />
            A Muse that embeds a video from another site, or that has an
            added sound track (its file still has the original sound),
            can&apos;t be downloaded or attached to a share by anyone, its
            creator included; you can still share its link. The same goes for
            every copy of such a Muse&apos;s video, such as a Muse made from a
            reshare or a Story of it. Creators choose
            whether others may download their Muses in Settings → Privacy
            → &ldquo;Allow others to download my Muses&rdquo; (on unless
            you turn it off). While it&apos;s off, nobody else gets a
            Download button for those Muses, and the device share sheet
            sends only the link, for the Muse and for copies of its video
            on Home or in Stories. Copies of a Muse&apos;s video elsewhere in
            the app (reshared to Home, sent in a chat, in a Story or a post
            made from it) never offer the original file: their full-screen
            viewer has no Save, and sharing them from your device attaches
            only the marked copy, under the same rules, or the link. Someone
            else&apos;s setting never stops the person who first uploaded a
            video from downloading their own Muse of it. You can always
            download your own Muses.
            Nobody is notified when a Muse is downloaded.
            <br />
            <br />
            These limits on copies are worked out from the originals that
            still exist, so they apply only while the original is still
            there: the Muse that sets the limit or, for an added sound
            track, a Story that carries that track. If the original is
            deleted (or a Story carrying the sound track is deleted or
            expires) and nothing else that sets the limit remains, the
            remaining copies can lose it: they may become downloadable, with
            the video&apos;s original sound, and copies in posts and chats
            can offer Save again, or attach the file without the yukon3t mark
            when you share it from your device. Deleting the original
            doesn&apos;t recall or protect copies other people already made.
            <br />
            <br />
            Turning downloads off is a deterrent, not a lock: YuKon3t
            can&apos;t stop someone who can watch a Muse from recording their
            screen or keeping the video their app plays, and a copy already
            downloaded can&apos;t be called back.
          </>
        ),
      },
      {
        id: "share-post-muse",
        q: "Can I share a post to Muse?",
        a: (
          <>
            Yes — any post with a video (up to 5 minutes) can be shared to
            Muse: open the share menu on that post and tap &ldquo;Share to
            Muse.&rdquo; It becomes a new Muse under your own name, crediting
            the original with a &ldquo;View original post&rdquo; link, and
            the original author gets notified and credited with a share, the
            same as sharing it to your Story or a Circle. Posts without
            video (text, photo, link, embed, GIF) can&apos;t be shared to
            Muse — there&apos;s no non-video Muse format. Whether others can
            download your new Muse follows your own download setting; if the
            video came from someone&apos;s Muse with downloads turned off, or
            with its own sound track, nobody else can download it from yours
            either (with downloads off, the person who first uploaded the
            video still can). That lasts only while the original is still
            there; if it&apos;s deleted (or a Story carrying its sound track
            is deleted or expires), your Muse can lose that limit.
          </>
        ),
      },
      {
        id: "muse-feed-copy-same-likes",
        q: "When do a Muse and a post of the same video share one like count?",
        a: (
          <>
            Your own Muse and your own feed copy of it share one like count:
            when you reshare your Muse to Home, or share your own video post
            to Muse, the two show the same number, the different people who
            liked either of them, with nobody counted twice. Liking one shows
            as liked on the other too (wherever you can see it), and unliking
            removes your like from both. A copy someone else makes (their
            reshare of your Muse, or their Muse made from your post) has its
            own count: likes on it stay on it, and likes on yours stay on
            yours. A Muse has a heart Like button; an emoji reaction you left
            on a Muse before that still counts as your like (the heart shows
            filled), and tapping the heart removes it. The owner is
            notified only the first time you like either of their two copies.
            Ordinary reposts of a post already count their likes on the
            original post.
          </>
        ),
      },
      {
        id: "view-count-muse-mean",
        q: "What does the view count on a Muse mean?",
        a: (
          <>
            The eye icon under the caption counts how many times that Muse
            has been viewed, including your own views — it&apos;s a running
            total, not a unique-viewer count.
          </>
        ),
      },
      {
        id: "muse-play-sound",
        q: "Does Muse play with sound?",
        a: (
          <>
            Yes — Muse starts playing with the volume on as soon as it
            opens; tap the speaker icon near the top of the screen to mute
            it, and it stays muted as you scroll to the next Muse. Some
            browsers won&apos;t play sound until you&apos;ve tapped the page
            once — if yours does that, the video plays muted with a &ldquo;Tap
            for sound&rdquo; hint, and your next tap turns the sound on.
            <br />
            <br />
            When a Muse video finishes, Muse moves on to the next one by
            itself and plays it with the same sound setting you already have
            (if your browser will not start sound on its own, the next video
            plays muted with the same hint). It stays on the video instead if
            you paused it, are scrolling, have the comments or another panel
            open, or just dragged to the end of the video yourself. After the
            last Muse in the list, Muse waits a moment for more to load, then
            goes back to the first one (never straight away if the list is
            only one video long, or if it just came around a moment ago).
            Videos embedded from other sites (YouTube, TikTok and similar)
            cannot tell YuKon3t when they end, so they do not move on by
            themselves. If Reduce motion is on, the next Muse appears without
            the scrolling animation.
          </>
        ),
      },
      {
        id: "react-comment-muse",
        q: "Can I like or comment on a Muse?",
        a: (
          <>
            Yes. Tap the heart on the right to like a Muse (it turns red; tap
            it again to unlike), and the number under it is how many people
            liked it. You can also double-tap the video to like it: a double
            tap only ever likes (on a Muse you&apos;ve already liked it just
            shows the heart again), and the video carries on playing, or
            stays paused, just as it was. An emoji reaction you left on a Muse before the heart
            arrived still counts as your like. Emoji and GIFs live in the
            comments: the comment box has a quick-emoji row, a full emoji
            picker and a GIF search.
            <br />
            <br />
            Hold your finger on a Muse video to pause it while you hold, or
            tap it to pause: a bar along the bottom then shows how far along
            the video is and its full length (for example 0:12 / 0:45). Drag
            along the bar to jump to another moment; the video carries on
            from there if it was playing. With a keyboard, the bar can be
            focused and moved with the arrow keys (5 seconds at a time). The
            bar isn&apos;t shown for videos embedded from another site
            (YouTube, TikTok and similar), whose own player has its own
            controls.
            <br />
            <br />
            Tap the comment icon: the video keeps playing in a small rounded
            card at the top while the comments fill the lower part of the
            screen. Tap the video, drag the handle at the top of the comments
            down, or go back to return to the full-screen video. The creator,
            the commenter, or an admin can remove any comment. When the big
            heart pops up, a soft heartbeat (lub-dub) plays as it rises; it
            stays silent if &ldquo;reduce motion&rdquo; is on, during a call,
            or when the page is in the background, and it sits quietly under
            any video or audio that is playing. On iPhone, the silent switch
            mutes it too.
          </>
        ),
      },
      {
        id: "muse-comment-replies-likes-gifs",
        q: "How do replies, likes, emoji and GIFs work in Muse comments?",
        a: (
          <>
            Tap <strong>Reply</strong> under a comment to answer it: the box
            shows &ldquo;Replying to&rdquo; with the person&apos;s name and
            starts with their @username (you can cancel the reply). Replies
            sit under the comment they answer, one level deep: replying to a
            reply adds yours to the same thread and @mentions the person you
            answered. Tap &ldquo;View replies&rdquo; to open a thread and
            &ldquo;Hide replies&rdquo; to close it. Tap the heart next to a
            comment or reply to like it; the number next to it is how many
            people liked it.
            <br />
            <br />
            Next to the comment box, the emoji button opens a full emoji
            picker where the keyboard was, and the GIF button opens a GIF
            search (GIFs come from GIPHY). A comment or reply can be text, a
            GIF, or both. Emoji you used recently are listed first and are
            kept only on your device. The person you replied to gets a
            notification, and the Muse&apos;s creator gets one notification
            per new comment or reply, never two for the same one.
            <br />
            <br />
            You can delete your own comments and replies, and the
            Muse&apos;s creator can delete any comment or reply on their
            Muse; deleting a comment deletes its replies too. Comments and
            replies from accounts you&apos;ve blocked (or that blocked you),
            or that are no longer active, aren&apos;t shown. Muse comments can&apos;t
            be edited; to report one, report the person who wrote it.
          </>
        ),
      },
      {
        id: "need-keep-scrolling-see-theres",
        q: "Do I need to keep scrolling to see if there's more?",
        a: (
          <>
            No — Muse loads the next batch of videos in the background as you
            approach the end of what&apos;s currently loaded, so scrolling
            through feels continuous.
          </>
        ),
      },
    ],
  },
  {
    id: "ambient",
    title: "Ambient",
    items: [
      {
        id: "ambient-2",
        q: "What is Ambient?",
        a: (
          <>
            Settings → Ambient lets you pick a small Inner Circle — up to 8
            people you&apos;re already connected with — and share casual
            photo &ldquo;moments&rdquo; that only they can see, instead of a
            composed public post. A moment disappears after 48 hours.
          </>
        ),
      },
      {
        id: "who-see-ambient-moments",
        q: "Who can see my ambient moments?",
        a: (
          <>
            Only people who&apos;ve added <em>you</em> to their own Inner
            Circle — never anyone else, and never your public profile, Feed,
            or Discover. Adding someone to your Inner Circle is one-directional,
            like subscribing: they don&apos;t need to add you back for you to
            see theirs. They also have to still be connected with you: if
            either of you blocks the other, or you&apos;re no longer
            connected, your moments stop showing for them (and blocking
            removes each of you from the other&apos;s Inner Circle).
          </>
        ),
      },
      {
        id: "there-lock-screen-watch-widget",
        q: "Is there a lock-screen or watch widget for this?",
        a: (
          <>
            Not yet — that needs real native development for each platform.
            Settings → Ambient shows an in-app preview of what your ambient
            feed would look like in the meantime, and a widget access token
            is already available to generate for whenever a widget exists.
          </>
        ),
      },
    ],
  },
  {
    id: "connecting-messaging-calls",
    title: "Connecting, messaging, and calls",
    items: [
      {
        id: "message-someone",
        q: "How do I message someone?",
        a: (
          <>
            You need an accepted connection first — send a request from
            their profile or Discover. Once connected, message them from
            Connections or start a new conversation under Messages.
          </>
        ),
      },
      {
        id: "reply-specific-message",
        q: "How do I reply to a specific message?",
        a: (
          <>
            Swipe a message to the right (or open its &ldquo;⋯&rdquo; menu
            and tap &ldquo;Reply&rdquo; if you&apos;re on desktop) to quote
            it in your reply — the other person sees exactly which message
            you&apos;re responding to, useful once a chat has moved on to a
            few topics at once.
          </>
        ),
      },
      {
        id: "forward-message",
        q: "Can I forward a message to another chat?",
        a: (
          <>
            Yes. Open the message&apos;s &ldquo;⋯&rdquo; menu and tap
            &ldquo;Forward&rdquo;, pick up to 5 of your chats (search by name
            or @username), then tap Send. Text, links, photos, videos, GIFs
            and voice notes can be forwarded. Each chat gets a copy as a new
            message from you, with a small &ldquo;Forwarded&rdquo; label; the
            label doesn&apos;t say who wrote it or which chat it came from, and
            the people there are notified as for any message. The copy is
            yours: deleting the original doesn&apos;t remove it from the other
            chats, and you can delete your copy like any message you sent.
            Some messages can&apos;t be forwarded: view-once photos and videos,
            deleted messages, messages under review, story replies and
            messages in a secret chat. Secret chats, hidden chats and chats
            with someone you&apos;ve blocked (or who blocked you) aren&apos;t
            offered as places to forward to, and nothing forwarded ever goes
            into a secret chat. Like all chat text, forwarded text isn&apos;t
            scanned automatically; our Community Guidelines still apply and
            anyone in the chat can report it.
          </>
        ),
      },
      {
        id: "tap-address-open-google-maps",
        q: "Can I tap an address in a message to open it in Google Maps?",
        a: (
          <>
            Yes, for most street addresses with a house number. In a chat message
            the app recognises English-style addresses with the number first,
            such as &ldquo;123 Main St, Springfield, IL 62701&rdquo; (written
            in all lowercase it needs the full street word, so &ldquo;123 main
            street&rdquo; works but &ldquo;123 main st&rdquo; doesn&apos;t), PO
            boxes (&ldquo;PO Box 123&rdquo;), hyphenated numbers such as
            &ldquo;12-34 Main St&rdquo;, layouts with the street name first and
            the number after, as in German, Dutch, Spanish, Italian and
            Portuguese (&ldquo;Hauptstra&szlig;e 12&rdquo;, &ldquo;Calle Mayor 12,
            28013 Madrid&rdquo;, &ldquo;Via Roma 10&rdquo;, &ldquo;Rua Augusta
            100&rdquo;), and French addresses with the number first
            (&ldquo;12 rue de la Paix, 75002 Paris&rdquo;). A recognised
            address shows underlined, and tapping it opens it in Google Maps
            (in the Maps app where your device hands it over, otherwise in your
            browser). Arabic, Hindi and Swahili-style formats, landmarks
            without a street address and addresses without a house number
            aren&apos;t recognised, and if the text is unsure or unusual it
            simply doesn&apos;t become a link. This only works in chat messages, not in posts
            or comments. To share any other place, send a Google Maps
            link instead, which always works. YuKon3t doesn&apos;t send an address anywhere until
            someone taps it; once you do, Google Maps opens and Google then
            sees that address, under Google&apos;s own privacy policy.
          </>
        ),
      },
      {
        id: "send-photos-videos-voice-notes",
        q: "Can I send photos, videos, voice notes, or GIFs in a chat?",
        a: (
          <>
            Yes — the chat composer has an &ldquo;Add a photo&rdquo; and
            &ldquo;Add a video&rdquo; button (device, camera, or live
            recording), a GIF button, plus a microphone icon for a recorded
            voice note. Any message you send can be deleted for yourself, or
            for everyone if you sent it.
            <br />
            <br />
            A voice note or a video you record in the chat is sent as soon as
            you stop recording, with no extra Send step. Tap Cancel (or close
            the recorder) while recording to discard it instead; a recording
            shorter than a second isn&apos;t sent. If it can&apos;t be sent,
            it stays in the chat marked &ldquo;Not sent&rdquo; with Retry and
            Discard, and retrying never sends it twice.
          </>
        ),
      },
      {
        id: "send-shopping-list",
        q: "Can I send a shopping list in a chat?",
        a: (
          <>
            Yes. Tap the cart button under the chat&apos;s message box, give
            the list a name if you like, and type one item per row (press
            Enter for the next one); a list holds up to 30 items. Tap
            &ldquo;Send list&rdquo; and it arrives as a shared checklist:
            everyone in the chat, you included, can tick items off (and
            untick them), add items, and change or remove them, and everyone
            sees the changes as they happen. Like any chat text, items
            aren&apos;t scanned automatically, but our Community Guidelines
            still apply and a list can be reported. In a secret chat the list
            is sent as ordinary encrypted text instead, one line per item with
            an empty box in front, and those boxes can&apos;t be ticked: we
            can&apos;t read a secret chat, so we can&apos;t keep a shared list
            for it. Shopping lists can&apos;t be forwarded.
          </>
        ),
      },
      {
        id: "play-lost-in-translation",
        q: "What is Lost in Translation in a chat?",
        a: (
          <>
            <strong>Lost in Translation</strong> is a word game for two,
            played from a one-to-one chat with one of your connections. Tap
            the languages button under the chat&apos;s message box to start a
            game: it arrives in the chat as a game card, like any message, so
            the other person gets the usual message notification and nothing
            else. Open the card to play.
            <br />
            <br />
            Each round hides one word or idea. You get three clues in the
            language you use the app in, and the other person gets three
            different clues in theirs, so neither of you can solve it alone:
            share your clues in the chat (reading the chat in another language
            helps). Either of you can type the answer, in any of the
            app&apos;s nine languages; capitals, accents and spaces don&apos;t
            matter. A right answer completes the round for both of you. A game
            is three rounds, and finishing one moves you both up a level,
            through five levels: everyday objects, big ideas, idioms, proverbs
            and false friends. You can end a game at any time, and the two of
            you have one game going at a time.
            <br />
            <br />
            When you finish a level together, the app celebrates it: a short
            message at the top of the screen, &ldquo;Congratulations!
            You&apos;ve unlocked level 3 together: Idioms.&rdquo;, with
            confetti and a few seconds of applause. Each of you sees it once
            per level, on your own device, if you have the game or the chat
            open when the level is finished.
            The applause is made by the app itself (no recording), never plays
            when a page opens, and stays quiet during a call or live stream and
            on an iPhone set to silent. Tap the speaker button on the message
            to mute it (your device remembers that; tap it again to turn the
            applause back on), or the X to close the message; it also goes
            away by itself after a few seconds. With reduced motion turned on
            in your device&apos;s settings, you get the message without
            confetti.
            <br />
            <br />
            There are no scores, points, rankings, timers or prizes, and
            nothing records who answered. We keep only your shared progress as
            a pair: which level you&apos;re on, which words you&apos;ve found
            together, and each game&apos;s round and status. The game is only
            offered between two connected people in a one-to-one chat, never
            in group chats or secret chats; in a chat you&apos;ve hidden, it
            works while your hidden chats are unlocked, like the chat itself.
            Blocking the other person ends the game, and deleting the card for
            everyone removes it. To slow down guessing, each person can try 10
            answers per round an hour, and a pair 30 an hour in all.
          </>
        ),
      },
      {
        id: "send-photo-video-disappears-after",
        q: "Can I send a photo or video that disappears after it's viewed?",
        requiresViewOnce: true,
        a: (
          <>
            Yes, in one-to-one chats (not group chats). Attach a photo or
            video, switch on &ldquo;View once&rdquo; next to it, and send;
            it goes without a caption, and videos are limited to 64MB. The
            other person sees &ldquo;tap to view once&rdquo; and can open it
            a single time. When they do, the file is deleted from our
            storage: normally the moment it appears on their screen, and
            within a few minutes at most if their app closes or loses its
            connection first. After that nobody can open it again: not them,
            not you, not YuKon3t. If it&apos;s never opened it expires
            after 14 days, and deleting the message for everyone before
            it&apos;s opened removes it too. What stays is the record that a
            view-once message was sent and whether (and when) it was opened;
            you&apos;ll see &ldquo;Opened&rdquo; on your side.
            <br />
            <br />
            What it can&apos;t do: stop someone keeping a copy. Screenshots
            and screen recording can&apos;t be prevented. On the mobile apps
            you&apos;re notified when a screenshot is detected in the chat,
            but a photo of the screen taken with another device can&apos;t
            be detected at all. Only send what you&apos;d be comfortable
            with the other person keeping. And because nothing is kept, a
            view-once message that has been viewed can&apos;t be reviewed by
            our moderators if it&apos;s reported. Photos (and one still
            frame of each video) are checked automatically when sent, like
            any photo or video in a chat (for sexual content involving minors
            only; if that check can&apos;t run, the message isn&apos;t sent),
            and you can still report and block the sender.
          </>
        ),
      },
      {
        id: "see-photo-chat-full-screen",
        q: "Can I see a photo in a chat full-screen?",
        a: (
          <>
            Yes — tap any photo in a message to open it full-screen, the
            same viewer used for post images (pinch or scroll to zoom, tap
            outside or the X to close).
          </>
        ),
      },
      {
        id: "save-chat-photo-video",
        q: "Can I save a photo or video from a chat to my phone?",
        privateChatMediaNote: true,
        a: (
          <>
            Yes. Tap the download button in the corner of a photo or video in
            a chat, or Download in the full-screen photo viewer. In the app it
            goes to your phone&apos;s photos (on Android, in a YuKon3t album);
            in a browser it downloads like any other file. It&apos;s then on
            your device, so you can look at it or watch it offline. This works
            for photos and videos you received and for ones you sent. You can
            save up to 60 in 10 minutes.
            <br />
            <br />
            Some can&apos;t be saved: view-once photos and videos (our servers
            refuse them too, not only the app), photos and videos in a secret
            chat, GIFs, voice notes, deleted messages, messages under review, a
            video someone sent from Muse (use the Muse&apos;s own Download),
            chats with someone you&apos;ve blocked or who blocked you, chats
            you&apos;re no longer in, and a hidden chat while it&apos;s locked.
            If your phone&apos;s photo library won&apos;t take the file (such
            as a WebM video on an iPhone), the share sheet opens instead, where
            you can pick Save to Files or another app.
            <br />
            <br />
            The sender isn&apos;t told when you save something, and YuKon3t
            doesn&apos;t keep a list of what you saved. It works both ways:
            anyone who receives a photo or video from you can keep a copy, as
            with any messaging app, and even where saving isn&apos;t offered, a
            screenshot or screen recording can&apos;t be stopped. Only send
            what you&apos;d be comfortable with the other person keeping.
          </>
        ),
      },
      {
        id: "who-can-open-chat-media",
        q: "Who can open the photos, videos and voice notes in my chats?",
        requiresPrivateChatMedia: true,
        a: (
          <>
            New photos, videos and voice notes sent in a chat are kept in
            private storage, with no public link. They open only for people
            signed in to YuKon3t who are in that chat now. Someone who leaves
            a group, or is removed from it, can&apos;t open them any more, and
            neither can anyone once the chat is deleted. A block hides them as
            well (in a one-to-one chat for both people; in a group, between
            you and the person blocked), and so does a hidden chat while
            it&apos;s locked. A forwarded photo or video opens for the people
            in each chat it was forwarded to. If a message is reported, our
            moderators can open it to review it.
            <br />
            <br />
            The app opens each file through a short-lived link made for you:
            a photo&apos;s link works for about 30 minutes, a video&apos;s or
            voice note&apos;s for about 2 hours, and in a secret chat for up to
            15 minutes. A link someone already has keeps working until it runs
            out, even if they leave the chat in the meantime.
            <br />
            <br />
            Good to know: photos, videos and voice notes sent before this
            change are still stored the old way, where anyone who has their
            link can open them; we&apos;ll move them to private storage in a
            later step. A Muse shared into a chat still plays the Muse&apos;s
            own file. Secret chats encrypt the text of messages only: their
            photos, videos and voice notes are private in the same way as in
            any other chat, but not end-to-end encrypted. GIFs come from Giphy.
            And nobody can stop the people in a chat from taking a screenshot
            or recording their screen.
          </>
        ),
      },
      {
        id: "when-open-chat-jump-straight",
        q: "When I open a chat, does it jump straight to the newest message?",
        a: (
          <>
            Yes — opening a conversation, or switching to a different one,
            lands you scrolled to the newest message, and it keeps following
            new ones that arrive while you&apos;re already sitting in that
            chat. The message box also starts prefilled with the
            conversation&apos;s last message, sent or received, so it&apos;s
            quick to reply to or resend the same thing.
          </>
        ),
      },
      {
        id: "voice-video-calls-work",
        q: "How do voice and video calls work?",
        a: (
          <>
            Tap the phone or video icon on a connection&apos;s profile or in
            your chat with them. They&apos;ll get a ring (with your chosen
            ringtone — pick one under Settings → Calls) and can accept or
            decline. Accepting connects you into the call right away, even
            if their phone was locked or the app was in the background when
            it rang. On iPhone (YuKon3t 1.2 or later), accepting on the
            iPhone call screen answers in one step (tap Accept, or use the
            slider if the phone is locked), with no second Accept inside the
            app. If you&apos;re signed in on more than one iPhone, answering
            on one stops the others ringing. To end a voice call while the
            sound is coming through the earpiece, you can also press the
            side button. On speaker, or in a video call, the side button
            only locks the screen and the call carries on, so use the red
            hang-up button to end it. Starting or answering a call closes any
            menu, picker or list that was open, so the call always shows on
            top.
          </>
        ),
      },
      {
        id: "decline-call-with-message",
        q: "Can I decline a call with a message?",
        a: (
          <>
            Yes. When a call rings in the app, tap Message next to Decline and
            pick a quick reply (&ldquo;I&apos;m in a meeting.&rdquo;,
            &ldquo;Will call you right back.&rdquo;, &ldquo;Can&apos;t talk
            right now.&rdquo;, &ldquo;I&apos;m driving.&rdquo; and a few
            more), or type a short one of your own, up to 120 characters. The
            call is declined and stops ringing on all your devices, the
            caller sees your reply on their screen as the call ends, and it
            is also sent to them as an ordinary chat message from you, so they
            get the usual message notification if they&apos;ve already left
            the call screen. One reply per call, and nothing is sent if the
            call was answered, cancelled or stopped ringing first. Quick
            replies are offered for one-to-one calls only: not when someone
            adds you to a call that&apos;s already going, and not for a
            &ldquo;Private call&rdquo; (someone whose chat you&apos;ve hidden).
            If your chat with the caller is a secret chat, they still see the
            reply on the call screen, but no chat message is sent, because
            YuKon3t can&apos;t write into a secret chat. Decline, Message and
            Accept each take one tap, and the quick replies sit right under
            them: one tap on a reply declines the call and sends it. Message
            shows them all and lets you write your own. In a web browser, the call&apos;s notification
            closes as soon as YuKon3t&apos;s own incoming-call screen appears. On
            an iPhone, the iPhone&apos;s call banner keeps ringing alongside
            YuKon3t&apos;s while the app is open: answering or declining on
            either one answers or declines the call. When the app is closed or
            the phone is locked, the phone&apos;s own call screen rings
            instead. The iPhone&apos;s call screen has only Accept
            and Decline (Apple&apos;s call screen can&apos;t show other
            buttons): open YuKon3t while it rings to reply with a message. On
            Android, the incoming-call notification has Decline, Message and
            Accept, and it doesn&apos;t ring on top of YuKon3t while the app
            is open, so you hear one ring. Message opens YuKon3t straight on
            the quick replies, and the call keeps ringing until you pick one.
            This is available in the latest Android version of the app:
            update YuKon3t from Google Play if you don&apos;t have it yet. On
            older versions, the notification only has Accept and Decline and
            can still ring on top of the app.
          </>
        ),
      },
      {
        id: "call-while-in-call-or-live",
        q: "What happens if a call comes in while I'm already in a call or live stream?",
        a: (
          <>
            YuKon3t asks before anything changes. The new call still rings,
            and when you answer it (in the app, or from your phone&apos;s call
            screen or notification) you&apos;re asked &ldquo;Do you want to
            end current session and answer?&rdquo;. This covers a call, a
            call you&apos;re still ringing out on, a live stream you&apos;re
            hosting, on stage in or watching, a Collab session and a Circle
            voice room, also when it&apos;s minimized. End and answer leaves
            what you&apos;re in the same way your own Leave or Hang up button
            does (the other people in it are told), then connects the new
            call. Keep current session leaves what you&apos;re in exactly as
            it is and declines the new call, so the caller stops hearing it
            ring. Closing the question (Back, Esc or tapping outside it) also
            keeps your current session. If you&apos;re hosting a live stream,
            the question says that ending it ends it for everyone watching.
            If the caller hangs up while you decide, the question goes away
            and nothing changes. The same question comes up when you accept
            an invitation onto someone&apos;s live stream while you&apos;re in
            another session; keeping your session there just leaves the
            invitation open. Starting a call, joining a room or opening a
            live stream yourself doesn&apos;t ask. On iPhone, answering from
            the iPhone&apos;s own call screen can already change things
            before YuKon3t asks: iOS may switch the call sound over to the new
            call, and its &ldquo;End &amp; Accept&rdquo; button ends a call
            you answered on that iPhone.
          </>
        ),
      },
      {
        id: "add-more-people-call",
        q: "Can I add more people to a call?",
        a: (
          <>
            Yes — once a call is connected, tap the add-person icon next to
            the hang-up button and pick one of your connections. They get a
            normal incoming call and join the same call when they accept;
            while they haven&apos;t answered you&apos;ll see &ldquo;Calling
            …&rdquo; at the top of the call. Anyone in the call can add one
            of their own connections, up to 8 people in total. Someone who
            is already on another call, or who has a block in place with
            anyone in the call, can&apos;t be added. When a person hangs up
            they leave on their own and the call carries on for everyone
            else — it ends once only one person is left. If your phone shows
            the system call screen for it, that screen names only the person
            who added you.
          </>
        ),
      },
      {
        id: "put-call-hold",
        q: "Can I put a call on hold?",
        a: (
          <>
            Yes — tap the pause icon in the call controls to put a voice
            or video call on hold. This pauses your microphone and camera and
            stops you from hearing the other person, and they&apos;ll see
            that you&apos;ve put the call on hold. Tap the same button (now a
            play icon) to resume — your mic and camera pick back up exactly
            how they were before you held the call.
          </>
        ),
      },
      {
        id: "share-screen-during-call",
        q: "Can I share my screen during a call?",
        a: (
          <>
            Yes, from a computer&apos;s web browser: tap the screen icon in
            the call controls and choose what to share. The other person
            sees your screen instead of your camera until you tap it again
            to stop sharing. Putting the call on hold also stops sharing. In
            phone browsers and in the YuKon3t app for Android and iPhone the
            icon doesn&apos;t appear, because phones don&apos;t let a call
            capture the screen this way. You still see a screen someone else
            shares there. If your computer blocks the capture (for example on
            a Mac where your browser doesn&apos;t have the Screen Recording
            permission), a message tells you how to allow it.
          </>
        ),
      },
      {
        id: "live-translated-captions-call",
        q: "Can I get live translated captions during a call?",
        a: (
          <>
            Yes, in a 1:1 voice or video call. Tap the captions button in
            the call controls. You&apos;ll see what happens before anything
            starts: your speech is sent to an AI service (OpenAI) to be
            turned into text and translated. YuKon3t doesn&apos;t store the audio
            or the text; OpenAI may keep what it processes for a limited time
            under its own terms. The other
            person is then asked whether to allow it, and captions only start
            once both of you have agreed. While they&apos;re on, both of you
            keep hearing each other&apos;s real voice, each of you sees
            subtitles of what the other says in the language you use
            YuKon3t in (English, Spanish, French, Portuguese, Arabic, German,
            Italian, Hindi or Swahili), and
            &ldquo;Live captions on&rdquo; shows at the top of both screens;
            &ldquo;Show original&rdquo; switches to the words as they were
            said. Either of you can turn them off at any time with the same
            button, which stops them for both of you at once; they are off
            again for the next call, and turn themselves off after an hour.
            Your microphone is only captioned while it&apos;s on: muting or
            putting the call on hold pauses it. Each person has 120 minutes
            of their own speech captioned per month. Captions aren&apos;t
            available in calls with more than two people, can lag a second
            or two behind, and may be inaccurate, especially for languages
            the service recognises less well (for example Yoruba).
          </>
        ),
      },
      {
        id: "happens-call-switch-apps-lock",
        q: "What happens to a call if I switch apps or lock my phone?",
        a: (
          <>
            In the YuKon3t app for Android or iPhone, the call carries on:
            you and the other person can keep talking while the app is in
            the background or your screen is locked. Your camera pauses
            while you&apos;re away — phones don&apos;t let a backgrounded
            app keep filming — so on a video call the other person sees a
            note that your camera is paused, and your video picks back up
            when you return to the app. In a phone&apos;s web browser
            it&apos;s different: the browser suspends the page once you
            leave it, so a call there can&apos;t be kept going in the
            background — the other person will see that your connection
            was lost, and the call ends if you&apos;re not back within
            about a minute and a half. For calls you need to step away
            from, use the app. In the latest Android app, an ongoing
            notification with a <strong>Hang up</strong> button stays up for
            as long as the call lasts: Android needs it to keep the call
            running in the background, and you can end the call from there.
          </>
        ),
      },
      {
        id: "happens-connection-drops-during-call",
        q: "What happens if my connection drops during a call?",
        a: (
          <>
            The call isn&apos;t ended straight away. You&apos;ll see
            &ldquo;Reconnecting…&rdquo; while YuKon3t tries to get you back
            in, for up to about a minute — handy for a lift, a tunnel, or
            switching between Wi-Fi and mobile data. Meanwhile the other
            person sees that your connection was lost and is asked to
            wait. If you can&apos;t be reconnected in that time the call
            ends for both of you, and either of you can simply call again.
          </>
        ),
      },
      {
        id: "there-limit-long-call-last",
        q: "Is there a limit on how long a call can last?",
        a: (
          <>
            A single voice or video call can run for up to 12 hours. After
            that it ends automatically, and you can start a new one right
            away.
          </>
        ),
      },
      {
        id: "calls-lockdown-mode-cant-join",
        q: "Why does it say calls can't run here?",
        a: (
          <>
            Voice and video calls need WebRTC, the part of a browser that
            carries live audio and video. Some setups switch it off, most
            often an iPhone or iPad with Lockdown Mode on, and some browsers
            built into other apps. There YuKon3t says calls can&apos;t run
            instead of trying to connect, so you aren&apos;t left on a call
            that never starts. You can still decline a call or reply with a
            message. To fix it, open YuKon3t in the app or in Safari. If
            Lockdown Mode is on, turn it off for YuKon3t only: Settings →
            Privacy &amp; Security → Lockdown Mode → Configure Web Browsing,
            then switch YuKon3t off in the list of apps. In Safari you can do
            the same for the site alone from the page&apos;s website settings.
            Lockdown Mode stays on for everything else.
          </>
        ),
      },
      {
        id: "hear-ringing-sound-when-call",
        q: "Why do I hear a ringing sound when I call someone?",
        a: (
          <>
            That&apos;s the ringback tone, so you know the call is actually
            going through while you wait for them to answer — it stops as
            soon as they answer, decline, or you cancel.
          </>
        ),
      },
      {
        id: "says-already-have-call-someone",
        q: "It says I \"already have a call\" with someone and won't let me call again — what do I do?",
        a: (
          <>
            This happens if a previous call to that person is still marked
            as ringing or active (for example, if a call got interrupted).
            You&apos;ll see a popup offering to cancel that stuck call and
            immediately place a new one — tap &ldquo;Cancel it &amp; call
            again.&rdquo;
          </>
        ),
      },
      {
        id: "group-chats-work",
        q: "How do group chats work?",
        a: (
          <>
            Start one from Messages → &ldquo;New group&rdquo;: pick a name
            and at least 2 of your connections. Public groups can also be
            found under &ldquo;Discover groups&rdquo; — search by name and
            request to join, or open a public group&apos;s invite link. A
            group that isn&apos;t discoverable is invite-only: only its
            creator can add people, and nobody can ask to join it. You
            can&apos;t join a group, or be added to one, while you and
            someone in it have blocked each other. If you created a group, open it and use
            &ldquo;Add members&rdquo; any time afterward to bring in more of
            your connections. Any member can tap &ldquo;Leave group&rdquo;
            to exit on their own (ownership passes to the next member if
            the creator leaves); the creator also has a &ldquo;Delete
            group&rdquo; option that removes the whole group — messages and
            all — for everyone at once, once it&apos;s no longer needed.
            YuKon3t admins can also delete a group outright — for spam,
            duplicates, or a Guidelines violation — even if they never
            joined it.
          </>
        ),
      },
      {
        id: "typed-message-but-didnt-send",
        q: "I typed a message but didn't send it — is it gone if I leave the chat?",
        a: (
          <>
            No — whatever you&apos;ve typed but not sent is saved as a draft
            on your device the moment you type it. Switch to another
            conversation, close the app, or reload the page, and it&apos;ll
            still be sitting in the message box when you come back to that
            chat. It only clears once you actually send it (or delete the
            text yourself).
          </>
        ),
      },
      {
        id: "secret-chats",
        q: "What are secret chats?",
        a: (
          <>
            A secret chat is a one-to-one conversation where the text of your
            messages is end-to-end encrypted: it&apos;s locked on your phone
            and only unlocked on the other person&apos;s, so not even
            YuKon3t&apos;s servers can read it. You both have to turn it on —
            open the chat, tap the ⋯ at the top and choose &ldquo;Chat
            privacy&rdquo; — and the first time you&apos;ll choose a recovery
            passphrase. It works in
            one-to-one chats only, not group chats. Good to know: only
            message <em>text</em> is encrypted — photos, videos, voice notes
            and GIFs are still uploaded and checked like everywhere else, and
            messages sent before you both turned it on weren&apos;t encrypted.
            Posts, Muses, Stories, things shared in from other apps and
            forwarded messages never go into a secret chat (they can&apos;t be
            encrypted on your phone), so secret chats aren&apos;t offered when
            you share or forward; to send a link there, paste it into the chat
            yourself.
            Once it&apos;s on, nothing on screen marks the chat as secret:
            there&apos;s no label or lock in the chat or your inbox, and
            notifications just say &ldquo;New message&rdquo; — the same
            &ldquo;Chat privacy&rdquo; menu is on every one-to-one chat, and
            it&apos;s where you check that it&apos;s on, verify the code or
            turn it off. (Your inbox shows &ldquo;Message&rdquo; in place of
            the text, because we can&apos;t read it to preview it.) Secret
            chats do not have forward secrecy: your key stays the same, so
            someone who got into your unlocked phone could read that
            chat&apos;s saved history. And because we hand each of you the
            other&apos;s public key, open &ldquo;Chat privacy,&rdquo; tap
            &ldquo;Verify code&rdquo; and compare
            the security code with them in person or on a call — if it
            matches on both phones, nobody swapped a key in between and the
            chat is private even from us.
          </>
        ),
      },
      {
        id: "forget-recovery-passphrase-lose-phone",
        q: "What if I forget my recovery passphrase or lose my phone?",
        a: (
          <>
            Your recovery passphrase locks a backup of your key that we
            store but can&apos;t read. On a new phone, enter it to unlock
            your old secret chats. If you forget it <em>and</em> lose your
            phone, we can&apos;t recover your secret messages — that&apos;s
            the trade-off of encryption we can&apos;t open. You can start over
            with new keys, but secret messages sent under the old key can
            then never be read again, by you or the other person, and your
            secret chats switch off until you both turn them back on.
          </>
        ),
      },
      {
        id: "moderators-read-secret-chats-report",
        q: "Can moderators read secret chats? How do I report abuse in one?",
        a: (
          <>
            No — we can&apos;t read secret chats, so admins can&apos;t open
            them. (We don&apos;t scan the text of any chat automatically, secret
            or not, and moderators don&apos;t read messages or listen to
            calls: they see a message only if someone in the conversation
            reports it.) Our rules still apply
            there. If someone sends you something abusive, tap the ⋯ on that
            message and choose Report: the app tells you first that this
            shares that one message&apos;s text with our moderators, so they
            can review it. We can&apos;t independently verify it, so a report
            only contains what you choose to send. Photos and videos in
            secret chats still get the automatic check for child sexual abuse
            material, as in any chat.
            You can turn secret chat off at any time under &ldquo;Chat
            privacy&rdquo;.
          </>
        ),
      },
      {
        id: "birthday-reminders",
        q: "How do birthday reminders and wishes work?",
        a: (
          <>
            Sharing your birthday is on by default: on the day, your
            connections and members of your Circles are reminded. Only the day
            and month are ever shared, never the year or your age, and nobody
            you&apos;ve blocked or who has blocked you is reminded; in a private
            Circle, only its members are. It only applies from age 18 and when
            your date of birth is on your account. If your account doesn&apos;t
            have one yet (some older accounts don&apos;t), you can add it under
            Settings → Privacy → Birthday: you can only add it once and it
            can&apos;t be changed afterwards, and others still only ever see
            the day and month. Each of those people gets one
            quiet notification at midnight in their own time zone, with no
            sound or vibration (YuKon3t uses the time zone of the device they
            use the app on, and UTC until it knows it), and it also appears in
            their notifications list. If several people they know have a
            birthday that day, one notification covers them all. Tapping it
            lets them send you wishes: a reaction, a ready-made message or
            their own words. Each wish arrives as a direct message from that
            person, at most one per person per year, and you get one
            notification that sums them up instead of one per wish. On your
            birthday, a card from YuKon3t is also at the top of your profile
            all day, from midnight to the end of the day in your own time zone:
            you see a &ldquo;Happy birthday from YuKon3t&rdquo; greeting, and
            only the people your birthday is shared with (never anyone
            you&apos;ve blocked or who has blocked you) see that it&apos;s your
            birthday today there, with a button to send you wishes once their
            reminder has arrived. It never shows the date, the year or your
            age, and turning birthday sharing off removes it. On your
            birthday, your profile also has &ldquo;Play your birthday
            moment&rdquo;: a short full-screen celebration that shows the
            wishes you&apos;ve received so far as cards, with the same text as
            in your chats (never from a chat you&apos;ve hidden, or from anyone
            you&apos;ve blocked or who has blocked you). Only you see it, and it
            plays by itself the first time you open your profile that day on a
            device. When you send a wish, a short celebration shows it on its
            way, with a button to open the chat. To close either one, tap
            anywhere, press Esc or use Back; with Reduce Motion turned on in
            your device settings, it simply fades in, without moving. If you were
            born on February 29, your birthday is celebrated on February 28 in
            other years. To choose who is reminded, go to Settings → Privacy →
            Birthday and pick your connections, members of your Circles, or
            both. To stop sharing it, tap &ldquo;Turn off birthday
            sharing&rdquo; there: nobody is reminded from then on, though
            reminders already sent aren&apos;t recalled. Changed your mind? The
            same place has &ldquo;Turn on birthday sharing&rdquo;. If
            you&apos;re under 18, you can keep the default or turn it off, but
            once it&apos;s off it can only be turned back on from 18. If you
            join before you&apos;re 18, you get a one-time notification when
            your birthday starts being shared.
          </>
        ),
      },
      {
        id: "holiday-reminders",
        q: "How do public holiday reminders work?",
        a: (
          <>
            On the morning of a public holiday in your country, YuKon3t sends
            you one quiet notification, such as &ldquo;Today is Independence
            Day in Nigeria&rdquo; or &ldquo;Today is Memorial Day in the
            United States&rdquo;. It uses the country on your profile (you can
            change it with Edit profile) and arrives at around 8:00 in the time
            zone of the device you use the app on (UTC until the app knows
            it), with no sound or vibration. It also appears in your
            notifications list, and tapping it opens your Home feed. Reminders
            cover national public holidays and well-known days your country
            marks, such as Independence Day, Labour or Workers&apos; Day,
            Children&apos;s Day, Mother&apos;s Day and Father&apos;s Day. When
            a holiday falls on a weekend and the day off moves to another day,
            you&apos;re reminded once, on the holiday itself. If several
            holidays fall on the same day, one notification covers them all.
            Holiday names are shown in your app language where we have them,
            and in English otherwise. Holiday reminders are on for everyone by
            default; to stop them, untick &ldquo;Public holidays&rdquo; under
            Settings → Notifications and tap Save. The holiday calendar is
            built into YuKon3t, so your country isn&apos;t sent anywhere to work
            them out. A few countries aren&apos;t covered yet; if yours
            isn&apos;t, or your profile says &ldquo;Other / Not listed&rdquo;,
            you won&apos;t get these reminders.
          </>
        ),
      },
    ],
  },
  {
    id: "hidden-chats",
    title: "Hidden chats",
    items: [
      {
        id: "hiding-chat",
        q: "What does hiding a chat do?",
        a: (
          <>
            Open a chat, tap the ⋯ at the top and choose &ldquo;Hide
            chat.&rdquo; The first time, you choose a PIN of 4 to 8 digits.
            The chat then leaves your Messages list, stops counting toward
            your unread badges and the notification bell, and is no longer
            offered when you share something. For a one-to-one chat, the
            other person also disappears from your Connections list and from
            the pickers for starting a group, a call or an invite. Group
            chats can be hidden too. A new message in a hidden chat still
            reaches you, but the notification only says &ldquo;You have a new
            notification,&rdquo; with no name and no preview, and opens the
            Home screen. An incoming call from someone whose chat you&apos;ve
            hidden shows as &ldquo;Private call.&rdquo;
          </>
        ),
      },
      {
        id: "open-hidden-chat-unhide-one",
        q: "How do I open a hidden chat, and how do I unhide one?",
        a: (
          <>
            Press and hold the word &ldquo;Messages&rdquo; at the top of your
            Messages screen, or go to Settings, Privacy, &ldquo;Hidden
            chats.&rdquo; Enter your PIN and your hidden chats are listed.
            Both of those entry points are always there for everyone, so they
            don&apos;t show whether you&apos;ve hidden anything. The area
            locks again by itself after about 10 minutes, as soon as you
            leave the app or switch tabs with a hidden chat on screen, when
            you tap &ldquo;Lock now,&rdquo; and when you sign out. If you
            leave with a hidden chat on screen, the screen is covered right
            away; when you come back, you enter your PIN and land back in
            that chat. To unhide, open the chat, tap ⋯ and choose
            &ldquo;Unhide chat.&rdquo;
          </>
        ),
      },
      {
        id: "other-person-know-hid-our",
        q: "Does the other person know I hid our chat?",
        a: (
          <>
            No. Hiding is one-sided. They aren&apos;t told, nothing changes on
            their side, and their messages and calls are delivered as usual.
            They still see you in their own lists.
          </>
        ),
      },
      {
        id: "forgot-pin-happens-hidden-chats",
        q: "I forgot my PIN. What happens to my hidden chats?",
        a: (
          <>
            On the PIN screen, tap &ldquo;Forgot PIN?&rdquo; and confirm
            it&apos;s you with your account password. If your account has no
            password (you sign in with an email link, Google or Apple), we
            email you a code instead. Then choose a new PIN. Your chats stay
            hidden and nothing in them is lost. After 5 wrong PINs in a row
            you have to wait 15 minutes, and longer each time it happens
            again.
          </>
        ),
      },
      {
        id: "doesnt-hiding-chat",
        q: "What doesn't hiding a chat do?",
        a: (
          <>
            It hides the chat on your account; it doesn&apos;t encrypt it.
            The messages are stored like any other chat&apos;s, and our
            moderation still applies. If you want text that even we
            can&apos;t read, that&apos;s what &ldquo;Chat privacy&rdquo;
            (secret chats) is for, and you can use both on the same chat.
            Notifications that were already on your phone before you hid the
            chat aren&apos;t recalled, so clear them yourself. The person
            still appears in public places: search, Discover, their profile,
            and their posts, comments and likes. Tapping &ldquo;Message&rdquo;
            on their profile asks for your PIN. And anyone who knows your PIN
            and has your unlocked phone can open the hidden area.
          </>
        ),
      },
    ],
  },
  {
    id: "circles-collab-boards",
    title: "Circles and Collab Boards",
    items: [
      {
        id: "circle",
        q: "What's a Circle?",
        a: (
          <>
            A free interest or identity community — hobbies, causes,
            cultures, anything a group of members wants to organize around.
            Anyone can create one; joining and creating are always free.
          </>
        ),
      },
      {
        id: "who-see-shared-circle-sub",
        q: "Who can see what's shared in a Circle or sub-circle?",
        a: (
          <>
            That depends on the Circle&apos;s privacy. A{" "}
            <strong>public</strong> Circle&apos;s posts, videos and live
            streams are public: they can appear on Home and in search, can be
            reposted or shared to a Story, Muse or another Circle, and
            notify subscribers like any public post. A{" "}
            <strong>private</strong> Circle (or sub-circle) is visible only to
            its members: to everyone else it doesn&apos;t exist. It isn&apos;t
            listed, can&apos;t be found in search, and its name, picture,
            description, members, posts, videos, events, polls, channel
            conversations, voice rooms and live streams are all hidden from
            them. Its content never shows on Home, in search or on profiles,
            and can&apos;t be reposted or shared out. People join a private
            Circle only by invite: someone who has been invited sees its name,
            picture and description, with the invite, until they answer. A
            private channel inside a public Circle is members-only in the same
            way. Each sub-circle has its own privacy and its own membership:
            being in the main Circle doesn&apos;t let you see a private
            sub-circle, and vice versa.
          </>
        ),
      },
      {
        id: "pick-category-circle",
        q: "How do I pick a category for my Circle?",
        a: (
          <>
            Search for it when creating the Circle — the list covers general
            topics (Travel, Culture, Technology &amp; Startups, and more)
            plus specific job types and professions (Bookkeeping, Civil
            Engineer, Cybersecurity Analyst, Linux Administrator, and dozens
            more), so you can land on exactly the right one instead of a
            generic &ldquo;Professional&rdquo; bucket. You can pick up to 5
            categories for a single Circle if more than one genuinely fits.
          </>
        ),
      },
      {
        id: "rename-circle-change-its-theme",
        q: "Can I rename my Circle or change its theme, categories or privacy after creating it?",
        a: (
          <>
            Yes — the owner or a co-admin can tap the pencil icon next to the
            Circle&apos;s name on its page to change the name, its theme (the
            description of what the Circle is about that you wrote when
            creating it), its categories, and/or its privacy (public or
            private) at any time. Its URL never changes when you rename it, so
            existing links and bookmarks to it keep working. Making a Circle
            private hides it right away from everyone who isn&apos;t a member:
            it leaves the Circles list and search, and its posts, events and
            live streams (and reposts of its posts) disappear for them. It also
            makes its sub-circles private; existing members stay, and from then
            on people join only by invite. Making it public lets anyone find,
            join and see it, and clears any pending join requests since
            they&apos;re no longer needed; pending invites stay. Making a public
            Circle private withdraws its pending invites, so invite people
            again if you still want them in. A sub-circle under a private
            Circle can&apos;t be made public.
          </>
        ),
      },
      {
        id: "sub-circles",
        q: "What are sub-circles?",
        a: (
          <>
            A sub-circle is a smaller Circle that lives under a main Circle —
            for example a &ldquo;Design&rdquo; and a &ldquo;Marketing&rdquo;
            sub-circle under a &ldquo;Startup Founders&rdquo; Circle. Open the
            main Circle and the sub-circles you can see are listed right on
            its page: every public one, and a private one only if you&apos;re
            a member or have been invited to it. Each one has its own members,
            its own channels and posts, and its own member list on its own
            page. You can join any public sub-circle on its own — you
            don&apos;t have to join the main Circle first, and joining one
            doesn&apos;t join you to the others — while a private one, like
            any private Circle, is joined by invite only. Only the main
            Circle&apos;s owner can add sub-circles (tap &ldquo;Add a
            sub-circle&rdquo; on the main Circle&apos;s page). Sub-circles go
            one level deep, and a sub-circle under a private Circle is
            private too. Deleting a main Circle also deletes its
            sub-circles.
          </>
        ),
      },
      {
        id: "invite-people-private-circle",
        q: "How do I invite people to a Circle?",
        a: (
          <>
            On a Circle&apos;s page, its owner or a co-admin can tap
            &ldquo;Invite people&rdquo; and pick from their own connections, up
            to 50 at a time. This works for public and private Circles. Each
            person gets a notification and, on the Circle&apos;s page, an
            Accept/Decline prompt; on a public Circle, tapping &ldquo;Accept
            invite&rdquo; (or simply joining) accepts it. Nobody becomes a
            member until they accept, and declining doesn&apos;t notify anyone.
            When someone accepts, the admin who invited them is told; the
            owner and the other co-admins are told someone joined. A private
            Circle is invite-only: nobody else can find it or ask to join it,
            someone who was invited sees only its name, picture and
            description until they answer, and after declining it&apos;s hidden
            from them again. Inviting someone who asked to join before private
            Circles became invite-only simply lets them in. Every admin sees
            the &ldquo;Invited&rdquo; list with each invite&apos;s status and can
            cancel one that&apos;s still pending. Invites don&apos;t expire, but
            one can no longer be accepted once the person who sent it is no
            longer an admin of the Circle; the list marks it, and inviting that
            person again sends a fresh invite. Someone who declined, left or
            was removed can be invited again. A sub-circle is its own Circle,
            so invite people to it from its own page. Making a private Circle
            public keeps pending invites; making a public Circle private
            withdraws them, so invite people again if you still want them in.
            A private Circle can&apos;t be shared as a link or in chats: an
            invite is the only way to bring someone in.
          </>
        ),
      },
      {
        id: "share-circle",
        q: "How do I share a Circle?",
        a: (
          <>
            Press and hold a Circle wherever Circles are listed (or
            right-click it), or tap &ldquo;Share Circle&rdquo; on its
            page. <strong>Share in chats</strong> sends it to up to 5 of your chats
            at once (secret chats aren&apos;t listed), <strong>Share
            via…</strong> opens your device&apos;s share sheet, and{" "}
            <strong>Copy link</strong> copies its link. The message carries
            only the Circle&apos;s name and link, and anyone who opens the
            link while signed out is asked to sign in first. Only public
            Circles can be shared: a private Circle is invite-only, so its
            share sheet says so instead, and its owner and co-admins add
            people with &ldquo;Invite people&rdquo; on its page. The owner and
            co-admins of a public Circle can also invite their connections with
            &ldquo;Invite people&rdquo; on its page.
          </>
        ),
      },
      {
        id: "share-collab",
        q: "How do I share a collab?",
        a: (
          <>
            Press and hold a collab on the Collab board or in search results
            (or right-click it), or tap the Share button on its page.{" "}
            <strong>Share in chats</strong> sends it to up to 5 of your chats
            at once (secret chats aren&apos;t listed), <strong>Share
            via…</strong> opens your device&apos;s share sheet, and{" "}
            <strong>Copy link</strong> copies its link. The message carries
            only the collab&apos;s title and link. In the YuKon3t app,
            tapping that link in a chat opens the collab right in the app,
            and anyone who opens it while signed out is asked to sign in
            first. Only public collabs that are still open can be shared: a
            private collab is invite-only, so its share sheet says so
            instead, and its organizers add people with &ldquo;Invite
            people&rdquo; on its page. A closed collab can&apos;t be shared
            either.
          </>
        ),
      },
      {
        id: "invite-someone-circles-voice-channel",
        q: "How do I invite someone to a Circle's voice channel?",
        a: (
          <>
            Open the voice channel and tap &ldquo;Invite&rdquo; to pick from
            the Circle&apos;s members — any member can invite another, not
            just the owner/co-admins. The channel shows a running count of
            how many invites are pending, accepted, and declined. Accepting
            an invite doesn&apos;t drop someone straight into the room by
            itself — they still tap in to actually join, same as anyone else.
          </>
        ),
      },
      {
        id: "collab-board",
        q: "What's a Collab Board?",
        a: (
          <>
            A place to find cross-country skill exchanges, mentorship,
            professional services, events, and projects — the
            &ldquo;Type&rdquo; field is a searchable list (skill exchange,
            tax advising, bookkeeping &amp; accounting, career counseling,
            sales &amp; marketing, and dozens more) rather than a fixed
            handful of options. Posts can be scoped to specific countries or
            marked &ldquo;worldwide.&rdquo; Once you&apos;re a participant,
            you get access to that collaboration&apos;s group chat (text,
            photos, and videos) and a live video session with screen sharing,
            uploaded materials, and recording.
          </>
        ),
      },
      {
        id: "difference-between-public-private-collab",
        q: "What's the difference between a public and a private Collab Board?",
        a: (
          <>
            <strong>Public</strong>{" "}
            collaborations are announced to everyone
            and listed on the Collab Board — anyone can tap &ldquo;Request to
            Join,&rdquo; and the organizer or a co-admin screens each request
            (Approve/Decline) before granting access.{" "}
            <strong>Private</strong>{" "}
            collaborations are invite-only: the
            organizer picks specific connections to invite, either when
            posting or later via &ldquo;Invite people&rdquo; on the
            collaboration&apos;s page, and they&apos;re never listed or
            searchable — only the organizer and whoever&apos;s been invited
            or already joined can see them at all. You can also invite a
            whole Circle you created: each of its current members gets their
            own invite, and nobody joins unless they accept. An invited person
            sees an Accept/Decline banner on the collaboration&apos;s page
            until they respond.
          </>
        ),
      },
      {
        id: "starting-joining-collab-session-work",
        q: "How does starting or joining a Collab session work?",
        a: (
          <>
            Only the organizer or a co-admin can start a session from
            cold — they&apos;ll see a &ldquo;Start session&rdquo; button on
            the collaboration&apos;s page. On a public collaboration, tapping
            it connects them right away, no extra confirmation. On a private
            one, it first opens a short &ldquo;Start the session&rdquo; panel:
            &ldquo;Notify participants that the session is live&rdquo; (on by
            default) sends everyone already in the collaboration a
            notification, at most once every 30 minutes, and you can
            optionally invite more of your connections or up to five Circles
            you created, exactly as with &ldquo;Invite people&rdquo; (each
            person still accepts their own invite, and someone invited while a
            session is live is told so on the invite). Tap
            &ldquo;Start&rdquo; without picking anyone to just go live. If an
            invite can&apos;t be sent (for example, a Circle that would add
            more than 200 new invites), the session isn&apos;t started and
            nobody is notified. Everyone else only sees a
            &ldquo;Join session&rdquo; button once one&apos;s already
            underway (before that, the page just shows &ldquo;Waiting for the
            organizer to start the session&rdquo;). If a session&apos;s
            already underway when you go to start or join it, you&apos;ll get
            a quick &ldquo;ready to join?&rdquo; prompt first, since walking
            in on people already talking is a bigger interruption than
            starting fresh — decline it and nothing happens, you&apos;re not
            added to the call. Either way, the call opens full-screen
            automatically; tap the minimize icon (bottom right) to shrink it
            to a small widget while you use the rest of the app, the same as
            a 1:1 call.
          </>
        ),
      },
      {
        id: "collab-session-video-background",
        q: "Can I blur or change my background in a Collab session?",
        a: (
          <>
            Yes, on a computer. During a Collab session, tap the background
            button (the picture icon next to Leave session), or
            &ldquo;Background&rdquo; on the collaboration&apos;s page before
            you join, and pick None, Light blur, Strong blur or one of
            YuKon3t&apos;s own backgrounds (plain colours and soft
            gradients). It changes only your own video. You can also use a
            photo of your own: tap &ldquo;Choose a photo from this
            computer&rdquo; under the backgrounds. Your photo doesn&apos;t
            leave your device: it&apos;s checked, resized to fit the video and
            saved only on that device for your account (one photo;
            &ldquo;Change photo&rdquo; replaces it and &ldquo;Remove
            photo&rdquo; deletes it), it&apos;s never uploaded to YuKon3t or
            anywhere else, and nobody sees it except as the background of your
            own video. Saving it again removes its hidden details, such as
            where it was taken. JPEG, PNG, WebP and HEIC photos up to 15 MB
            work (HEIC only in browsers that open it, such as Safari); moving
            pictures and huge images don&apos;t. Signing out on that device
            deletes the photo and your background choice from it. Your choice is
            remembered on that device for your account and used again the
            next time you join; if your camera is off, it&apos;s used when you
            turn the camera on. It needs an up-to-date computer browser
            (Chrome, Edge, Firefox or Safari): our calling provider, Daily,
            doesn&apos;t support it in phone or tablet browsers or in the
            YuKon3t app, so the button doesn&apos;t appear there. The effect
            is added on your device by Daily&apos;s call software before your
            video is sent, so the picture of your room isn&apos;t sent
            anywhere separately: everyone, Daily included, gets only the video
            with the effect. The first time you turn one on, your browser
            downloads that effect software from Daily. If an effect can&apos;t
            be used, it switches off and you see a message; the call carries
            on (if your camera switched off with it, turn it back on).
            Effects use more of your computer&apos;s power, so an older
            computer may get slower. 1:1 calls and live streams don&apos;t
            have backgrounds yet.
          </>
        ),
      },
      {
        id: "schedule-recurring-collaboration-session",
        q: "Can I schedule a recurring collaboration session?",
        a: (
          <>
            Yes — when you post a collaboration (or edit one afterward),
            check &ldquo;Recurring session&rdquo; and pick which day(s) of
            the week and what time. Time is entered in UTC so everyone in
            the collaboration sees the same shared time regardless of where
            they are, rather than it silently shifting to a different day or
            hour for someone in another timezone. The organizer or a
            co-admin can change or remove the schedule anytime from
            &ldquo;Edit.&rdquo;
          </>
        ),
      },
      {
        id: "add-collaborations-session-own-calendar",
        q: "Can I add a collaboration's session to my own calendar?",
        a: (
          <>
            Yes — a collaboration with a recurring schedule shows an
            &ldquo;Add to Google Calendar&rdquo; link and a &ldquo;Download
            .ics&rdquo; link (for Apple Calendar, Outlook, or any other app
            that imports one) on its page, each carrying its own built-in
            reminder before the session starts. You&apos;ll also get an
            in-app notification shortly before each occurrence. Only the
            organizer and joined participants see these — not a casual
            visitor browsing a public collaboration they haven&apos;t
            actually joined.
          </>
        ),
      },
      {
        id: "share-screen-upload-material-during",
        q: "Can I share my screen or upload material during a Collab session?",
        a: (
          <>
            Tap the screen icon in the call controls (or the call&apos;s
            &ldquo;…&rdquo; More menu, if the tray is too narrow to show every
            icon) to share your screen with everyone in the session. This
            only works from a desktop browser — phone browsers and the
            YuKon3t app for Android and iPhone can&apos;t capture the screen
            for a call, so the icon doesn&apos;t appear there, a limitation of
            phones generally, not something specific to YuKon3t. For
            documents or images, tap the
            upload icon next to Leave/Minimize instead — the file opens
            immediately as a shared panel for everyone currently in the call,
            and stays posted in the collaboration&apos;s chat afterward for
            anyone who joins later.
          </>
        ),
      },
      {
        id: "leave-collab-session",
        q: "How do I leave a Collab session?",
        a: (
          <>
            Tap the red hang-up icon next to Minimize (or on the minimized
            widget if you&apos;ve already shrunk it). This leaves the
            session, not the collaboration itself — the session stays open
            for anyone still in it, and you can start / join it again
            anytime from the collab&apos;s page.
          </>
        ),
      },
      {
        id: "invite-someone-private-collaboration-approve",
        q: "How do I invite someone to a private collaboration, or approve a request to join a public one?",
        a: (
          <>
            For a private collaboration, the organizer or a co-admin taps
            &ldquo;Invite people&rdquo; on its page and searches their
            connections, or picks up to five Circles they created under
            &ldquo;Invite a Circle&rdquo; (up to 200 new invites at a time).
            Each Circle member gets their own invite and still chooses
            whether to accept; anyone already invited, anyone who declined
            before, and anyone blocked is skipped. The &ldquo;Invited&rdquo;
            list on the page shows each invite&apos;s status (pending, joined,
            or declined) — invites a co-admin sent to people you don&apos;t
            know are only counted, not named — and the organizer or a co-admin
            can cancel one that&apos;s still pending. Invites don&apos;t
            expire, but one can no longer be accepted once the person who sent
            it is no longer an admin of the collaboration; the list marks it,
            and inviting that person again (on their own or through a Circle
            they&apos;re in) sends a fresh invite. For a
            public one, pending requests show up in a &ldquo;Join
            requests&rdquo; list on the page with Approve/Decline buttons —
            approving adds them as a participant right away.
          </>
        ),
      },
      {
        id: "edit-collab-board-after-ive",
        q: "Can I edit a Collab Board after I've posted it?",
        a: (
          <>
            Yes — the creator (or a co-admin) can tap &ldquo;Edit&rdquo; on
            the board&apos;s page at any time to change the title, type,
            description, or countries, even after people have joined or a
            live session has already started. There&apos;s no lock on this —
            edit it as your plans evolve.
          </>
        ),
      },
      {
        id: "co-admins-circle-collab-board",
        q: "What do co-admins do in a Circle or Collab Board?",
        a: (
          <>
            A Circle or Collaboration&apos;s creator can promote any
            member/participant to co-admin, giving them the same day-to-day
            management powers (moderating posts, managing members, promoting
            further co-admins) — everything except deleting the whole Circle
            or closing the Collaboration outright, which stays with the
            original creator. In a Circle, the creator and every co-admin get
            a notification, on their phone too, when someone joins. If the new
            member accepted an invite, the admin who sent it is told the
            invite was accepted instead; an admin who approved someone&apos;s
            request to join isn&apos;t told about their own approval. The
            same person leaving and joining again notifies each admin at most
            once a day, and nobody you&apos;ve blocked (or who blocked you)
            triggers one.
          </>
        ),
      },
      {
        id: "polls-circle-collab-board",
        q: "How do polls work in a Circle or Collab Board?",
        a: (
          <>
            A Circle&apos;s creator or co-admins (or a collaboration&apos;s
            organizer or co-admins) can start a <strong>poll</strong> from
            the Polls section of its page: a question with 2 to 10 choices,
            or a <strong>find-a-time</strong> poll whose choices are dates
            and times. Times are entered and shown in UTC so everyone shares
            one reference, with your own local time shown next to each.
            Members (or participants) are notified and can vote, change their
            vote or withdraw it at any time while the poll is open; results
            update live as people vote. A private
            Circle&apos;s or collaboration&apos;s polls are visible only to
            its members.
            <br />
            <br />
            Results show only how many people picked each choice, never who
            voted for what, not even to admins. Whoever made the poll, and the
            Circle&apos;s or collaboration&apos;s admins, can edit it, close
            or reopen it, or delete it. If a choice that already has votes is
            changed or removed, its votes are removed (you&apos;re asked
            first), so no vote ends up counting for something its voter
            didn&apos;t pick; those voters can simply vote again.
            <br />
            <br />
            When a find-a-time poll has a winner, an admin (or the poll&apos;s
            creator, once it&apos;s closed) can schedule it: in a Circle this
            posts an event people can RSVP to and add to their calendar; on a
            Collab Board it adds a one-off session (a collaboration can have
            several, each listed on its page until it starts), with the usual
            reminder shortly before. Everyone who voted is notified.
          </>
        ),
      },
      {
        id: "circle-events-coming-up",
        q: "How do events work in a Circle?",
        a: (
          <>
            Any member can post an <strong>event</strong> in a Circle by
            adding a date, time and place to a post. The Circle&apos;s page
            lists what&apos;s <strong>coming up</strong>, soonest first, in your
            own time, with how many people are going (and how many said maybe)
            and two buttons to answer: <strong>Going</strong> or{" "}
            <strong>Maybe</strong> (tap your answer again to take it back).
            Each event also has <strong>add to calendar</strong> (Google
            Calendar, or a calendar file when you&apos;re using YuKon3t in a
            web browser), and the usual reminder shortly before it starts if
            you answered Going or Maybe. Bringing something from the list
            doesn&apos;t depend on your answer. A private Circle&apos;s events, and a private channel&apos;s,
            are visible only to the people who can see that Circle or channel.
            <br />
            <br />
            Tap <strong>Event details</strong> on the event in the Circle (or
            open the event&apos;s own page) for the calendar links and the
            list. There its organizer (whoever posted it, or the Circle&apos;s
            creator and co-admins) can start a{" "}
            <strong>who&apos;s bringing what</strong> list of up to 20 items.
            Any member who can see the event can claim an item (one person per
            item) and let it go again; the organizer can edit, remove or
            unassign items. Everyone who can see the event sees who claimed
            what.
            <br />
            <br />
            The organizer can also <strong>remind people who haven&apos;t
            replied</strong>: members who can see the event and haven&apos;t
            answered at all (Going or Maybe) get one notification. This works only
            before the event starts and at most once every 12 hours.
            <br />
            <br />
            When posting an event in a Circle you can make it{" "}
            <strong>repeat</strong> every week, every 2 weeks or every month
            (same day of the month, or its last day in shorter months), for 2
            to 12 dates or until a date up to a year away. Each date is its own
            event with its own replies and list. The next date is posted
            automatically shortly after the previous one starts, without
            notifying anyone, and the organizer can stop the repeat at any
            time. Dates follow UTC, so in places that change their clocks the
            local time can shift by an hour.
            <br />
            <br />
            Before an event starts, its organizer can{" "}
            <strong>reschedule</strong> it to a new date and time or{" "}
            <strong>cancel</strong> it, with an optional short reason that is
            shown on the event. Everyone going and everyone bringing something
            is notified (the event&apos;s author too, if someone else made the
            change). A rescheduled event keeps its replies and list, shows the
            time it moved from, and sends its reminder again for the new time;
            re-adding it to a calendar updates the entry instead of adding a
            second one. A cancelled event stays visible marked
            &quot;Cancelled&quot;, leaves the coming-up list and takes no more
            replies or reminders. Cancelling one date of a repeating event
            doesn&apos;t stop the repeat unless the organizer also chooses to
            stop it.
          </>
        ),
      },
      {
        id: "event-organizer-tools",
        q: "What can an event's organizer do: updates, attendance and exports?",
        a: (
          <>
            An event&apos;s organizers (whoever posted it, or the
            Circle&apos;s creator and co-admins) see{" "}
            <strong>Organizer tools</strong> in the event&apos;s details. Nobody
            else does.
            <br />
            <br />
            <strong>Post an update</strong> sends a short message (up to 500
            characters) to everyone who answered Going or Maybe, and to the
            event&apos;s author: a notification on their phone and in the app.
            The latest updates are also pinned on the event under
            &quot;Organizer updates&quot;, so anyone who can see the event, and
            anyone who replies later, can read them, with a Translate button
            when one is in another language. Only people who are still members
            of the Circle and can see the event are notified, never anyone who
            has blocked the organizer or been blocked by them. An event can get
            at most 5 updates in any 24 hours, from before it starts until a day
            after. To stop getting an event&apos;s updates, take your answer
            back. Whoever wrote an update can edit it (it is marked
            &quot;edited&quot; and nobody is notified again), and any organizer
            can delete one; a deleted update disappears from the event, but
            notifications already sent stay.
            <br />
            <br />
            <strong>Attendance</strong>: from an hour before the event starts
            until a day after, organizers can open a list of everyone who
            answered (each marked Going or Maybe), tick who actually came, and
            add a member who came without replying (a walk-in). The open list
            refreshes every 20 seconds, so several organizers can check people
            in together. They then see how many said they were going, how many
            said maybe and how many attended, also after the event. Only organizers ever see who
            attended; you can&apos;t mark yourself. We keep who ticked you and
            when, and delete it when the event or your account is deleted.
            <br />
            <br />
            <strong>Export</strong> lets organizers save a spreadsheet (CSV) of
            one event, or of every date of a repeating one: for each person who
            answered, attended or is bringing something, their display name,
            username, their answer (Going or Maybe) and when they gave it,
            whether they attended and what they&apos;re bringing. Nothing else about anyone is in it (no
            email address or phone number), nor anyone blocked either way with
            the organizer. In a web browser it downloads as a file; in the app,
            where downloads don&apos;t work, it is shown as text to copy.
            Once saved, a copy is outside YuKon3t and in the organizer&apos;s
            hands.
          </>
        ),
      },
      {
        id: "circle-cipher-quest",
        q: "What is Cipher Quest in a Circle?",
        a: (
          <>
            <strong>Cipher Quest</strong> is a chain of puzzles a
            Circle&apos;s members solve together, over days. The first quest,
            The Lighthouse Ledger, has five levels: a cipher, a logic puzzle, a
            number puzzle, a walk on a map and a final puzzle that needs every
            earlier answer. It&apos;s in the Quest section of a Circle&apos;s
            page, for members only: a private Circle&apos;s quest is seen only
            by its members, and a guest preview can&apos;t play.
            <br />
            <br />
            Each level has three clue shards, and each member sees just one of
            them, so nobody can solve a level alone: share yours in one of the
            Circle&apos;s channels and ask for the others. Which shard you see
            depends on when you joined the Circle, so it can change when people
            join or leave. Any member can start the quest once the Circle has
            at least 3 members, and any member can enter an answer (capitals,
            accents, spaces and punctuation don&apos;t matter). A correct answer
            opens the next level for the whole Circle, and solved levels stay
            listed with their answers. If the Circle drops below 3 members, the
            quest pauses with its progress kept and carries on when there are 3
            again.
            <br />
            <br />
            When your Circle solves a level, the app celebrates it: a short
            message at the top of the screen, &ldquo;Congratulations!
            You&apos;ve unlocked level 2 of 5 together.&rdquo; (or &ldquo;Your
            Circle has completed the quest together!&rdquo; after the final
            level), with confetti and a few seconds of applause. The member
            whose answer opens the level sees it right away; other members see
            it once the Circle page they have open shows the new level. Each
            member sees it once per level, on their own device.
            The applause is made by the app itself (no recording), never plays
            when a page opens, and stays quiet during a call or live stream and
            on an iPhone set to silent. Tap the speaker button on the message
            to mute it (your device remembers that; tap it again to turn the
            applause back on), or the X to close the message; it also goes
            away by itself after a few seconds. With reduced motion turned on
            in your device&apos;s settings, you get the message without
            confetti.
            <br />
            <br />
            There are no scores, points, rankings, timers or prizes, and nobody
            is notified about the quest. We keep only the Circle&apos;s shared
            progress (which level it&apos;s on, and when it started and
            finished), never who answered or what anyone tried. To slow down
            guessing, each person can try 10 answers per level an hour, and a
            Circle 30 an hour in all.
          </>
        ),
      },
    ],
  },
  {
    id: "gifts",
    title: "Gifts and challenges",
    items: [
      {
        id: "what-are-gifts-can-i-use",
        q: "What are gifts, and can I use them yet?",
        a: (
          <>
            Gifts are small digital items you can send someone:{" "}
            <strong>stickers</strong>, <strong>profile frames</strong> (a ring
            around a profile picture), <strong>badges</strong> (shown next to a
            name) and <strong>live effects</strong> (a short animation over a
            live stream). A <strong>gift box</strong> holds several of them, and
            the picker always shows what&apos;s inside before you send it. Gifts
            are grouped into five sections: Love &amp; Emotion, Celebrate &amp;
            Inspire, Gaming Arena, Luxury Universe, and Culture &amp; Community.
            <br />
            <br />
            The <strong>gift marketplace</strong> shows 37 gifts in nine
            categories (Love &amp; Romance, Birthday, Congratulations, Luxury,
            Cute &amp; Fun, Gaming, Lifestyle, Celebration and Special Moments),
            with search, filters, a preview and your gift history. Each gift has
            a rarity (Common, Rare, Epic or Legendary), which only changes how
            it looks, never what it gives. Gift art is still being finished, so
            some gifts look simpler for now.
            <br />
            <br />
            {GIFTS_OPEN
              ? "Gifts are open to every member; sending one needs a verified account, and the rules below say who can send and receive them. "
              : "Gifts are rolling out gradually, so you may not see them yet: a gift can only be sent between two people who both have gifts. "}
            Paid gifts
            are sent with Y3T Coins
            {COIN_STORE_OPEN ? "" : ", which are granted by YuKon3t: there is no way to buy coins or gifts with money"}
            . The kind words and Thank You stay free.
          </>
        ),
      },
      {
        id: "y3t-coins",
        q: "What are Y3T Coins, and can I buy them?",
        a: (
          <>
            Y3T Coins are what paid gifts are sent with.{" "}
            {COIN_STORE_OPEN
              ? ""
              : "They are granted by YuKon3t, and you can't buy them: there is no payment, card or app store purchase anywhere for coins or gifts. "}
            Coins have no cash
            value, can&apos;t be transferred to anyone, sold or cashed out, and
            can only be spent on gifts.
            <br />
            <br />
            When you send a gift, the price is the gift&apos;s price in coins
            times how many you send (up to 10 at once, to one person), and your
            balance and what&apos;s left are shown before you confirm. Coins are
            taken only once even if you tap Send twice or retry after a lost
            connection. If a gift can&apos;t be delivered after all (for example
            because of a block or the person&apos;s gift settings), its coins
            are returned to you.
          </>
        ),
      },
      {
        id: "buy-y3t-coins",
        q: "How do I buy Y3T Coins?",
        requiresCoinStore: true,
        hideInNativeApp: true,
        a: (
          <>
            On the YuKon3t website, in a browser: open the Coins page from the
            gift marketplace, pick a pack and pay on a secure Stripe page. The
            coins are added to your balance as soon as the payment is confirmed,
            usually within a minute; if the page still says it is processing, you
            can leave it and they are added automatically. If you started a
            checkout and didn&apos;t pay, you can cancel it on the Coins page;
            nothing is charged. Packs run from $4.99
            to $99.99, the larger ones with bonus coins, and depending on where
            you live, sales tax or VAT may be added at checkout.
            <br />
            <br />
            You must be 18 or older, have a verified email address and an account
            at least 7 days old. For safety there is a limit of $200 of coins in
            24 hours and a maximum balance. Coins have no cash value, can&apos;t
            be transferred to anyone, sold or cashed out, and can only be spent
            on gifts.
          </>
        ),
      },
      {
        id: "coins-refunds-and-disputes",
        q: "Can I get a refund for coins I bought?",
        requiresCoinStore: true,
        hideInNativeApp: true,
        a: (
          <>
            All coin sales are final, except where the law gives you a right to a
            refund. Coins you have already spent on gifts are not returned. If a
            charge looks wrong (a payment you don&apos;t recognise, a double
            charge or coins that didn&apos;t arrive), write to us from the email
            address on your account with the date and amount and we will look
            into it. If you dispute the charge with your bank instead, the coins
            from that purchase are taken back from your balance; if they were
            already spent, buying coins and sending gifts are paused on your
            account while we review it.
          </>
        ),
      },
      {
        id: "who-can-send-receive-gifts",
        q: "Who can send me a gift, and who can I send one to?",
        a: (
          <>
            You need to be 18 or older to send a gift; an account without a date
            of birth on record counts as under 18. Someone under 18 can receive
            gifts only from their accepted connections, and never during a live
            stream. Nobody can send a gift to someone who has blocked them or
            whom they have blocked.
            <br />
            <br />
            Under Settings → Gifts you choose <strong>who can send me gifts</strong>:
            Everyone, My connections (the starting setting) or Nobody. You can
            add an optional note of up to 140 characters to a gift you send. Our
            Community Guidelines apply to the note like anything else, and a
            reported gift can be removed by our moderators.
          </>
        ),
      },
      {
        id: "who-sees-who-sent-gift",
        q: "Who can see who sent me a gift?",
        a: (
          <>
            Only you. When you open a gift, it shows on your profile, but visitors
            to your profile see the gift, never who sent it. A gift sent from a
            1:1 chat also appears as a card in that chat, which only the two of
            you can see. Gifts you haven&apos;t opened yet are visible only to
            you, and nobody you&apos;ve blocked (or who has blocked you) sees
            your gifts at all.
          </>
        ),
      },
      {
        id: "kind-words-free-thank-you",
        q: "What are kind words, and the free Thank You?",
        a: (
          <>
            <strong>Kind words</strong> are nine free gifts: Thank You,
            Appreciate You, Cheering You On, Proud of You, Purple Heart, Warm
            Hug, Little Sunflower, Good Vibes and Thinking of You. You can send them
            from a profile or a 1:1 chat (not in a live stream), following the
            same rules as any gift, up to 20 a day in all and up to 3 a day to
            the same person.
            <br />
            <br />
            When you receive a gift, you can send one free{" "}
            <strong>Thank You</strong> back for it, once per gift received. It
            goes into the chat the gift came from when that&apos;s still
            possible, otherwise to the sender&apos;s gifts. A Thank You
            can&apos;t itself be thanked.
          </>
        ),
      },
      {
        id: "gift-picker-suggests-first",
        q: "Why does the gift picker suggest some gifts first?",
        a: (
          <>
            On certain days, the picker puts gifts that suit an occasion first,
            on a <strong>Right now</strong> shelf, with a short reason such as
            &quot;It&apos;s their birthday today&quot;; in a 1:1 chat a small
            gift idea you can dismiss may also appear. The occasions are: the
            person&apos;s birthday (only if their birthday sharing includes you),
            the anniversary of the day they joined YuKon3t, the anniversary of
            your connection (only if you both turned that on under Settings →
            Gifts), the anniversary of when they joined a Circle you&apos;re
            both in, a public holiday in the country on their profile (only
            with their holiday reminders and &quot;Culture occasion
            prompts&quot; both on), around one of their Circle events you can
            see, a challenge they won (for 72 hours), and something they shared
            about themselves.
            <br />
            <br />
            Under Settings → Gifts → My occasions you can share a graduation, a
            new job, an achievement or a milestone: one of each kind every 30
            days, shown for 7 days, and you can remove it at any time. No dates
            or ages are ever shown. Occasions only change the order of the
            picker: they never send anyone a notification. You can turn Culture
            occasion prompts off in Settings → Gifts, and we never try to work
            out anyone&apos;s religion: holidays come only from the country on a
            profile.
          </>
        ),
      },
      {
        id: "open-hide-wear-showcase-gifts",
        q: "What can I do with a gift I've received?",
        a: (
          <>
            You&apos;ll find your gifts in the Gifts area of your profile. You
            can <strong>open</strong> a gift (from then on it shows on your
            profile), <strong>hide</strong> it from your profile (what it gave
            you stays yours), <strong>wear</strong> a frame or badge you own
            (one of each at a time), and <strong>pin</strong> up to 3 opened
            gifts to a showcase on your profile. You can also{" "}
            <strong>report</strong> a gift: only its recipient can, and our
            moderators can remove a gift that breaks the rules, which also takes
            off any frame or badge it gave you.
            <br />
            <br />
            Opening a gift plays a short reveal, full screen on a phone and in a
            larger window on a tablet or computer: the gift&apos;s name and
            rarity, who sent it, and their note if they added one. You can{" "}
            <strong>replay</strong> it, and send your free Thank You straight
            from there. Close it with the X, Esc or Back. The preview in the
            gift marketplace plays the same reveal with a sample sender and
            note, and buys or sends nothing.
            <br />
            <br />
            <strong>Gift history</strong> (in the gift marketplace, and linked
            from the Gifts area of your profile) lists the gifts you&apos;ve
            sent and received; from there you can open a new gift or replay one
            you&apos;ve opened. The notification for a new gift says who sent
            it and which gift it is.
          </>
        ),
      },
      {
        id: "numbered-gifts-no-cash-value",
        q: "What does the number on a gift mean, and are gifts worth money?",
        a: (
          <>
            Some gifts are numbered editions: each copy gets the next number in
            the order it was given (No. 1, No. 2, and so on), never at random.
            The number is cosmetic and only you see it; visitors to your profile
            see the gift without its number.
            <br />
            <br />
            Gifts have no cash value. They can&apos;t be transferred, traded,
            sold or cashed out, and a numbered gift is worth no more than any
            other. See our{" "}
            <a href="/legal/terms" className="text-accent hover:underline">
              Terms of Service
            </a>
            .
          </>
        ),
      },
      {
        id: "gifts-during-live-stream",
        q: "What happens when someone sends a gift during a live stream?",
        a: (
          <>
            Someone watching a live stream can send its host a gift that has a
            live effect (kind words and Love &amp; Emotion gifts aren&apos;t
            offered there). You need to be watching already, so sending a gift
            doesn&apos;t take a place under the live&apos;s viewer limit. The
            effect plays over the stream for a few seconds for everyone watching
            who has gifts, only one at a time, and it never names who sent it
            or to whom. Effects don&apos;t flash. A host under 18 can&apos;t
            receive gifts in a live stream.
          </>
        ),
      },
      {
        id: "challenges-arena-champion",
        q: "What are challenges and the Arena Champion badge?",
        a: (
          <>
            A <strong>challenge</strong> is something a Circle&apos;s owner or
            co-admins put up in their Circle, or a host puts up during their own
            live stream (for example &quot;Best trick shot tonight&quot;).
            Members, or the people watching, join, and the host declares 1 to 10
            winners from the people who joined, all equal: at least 2 people
            besides the host must have joined, and the host can&apos;t pick
            themselves. The host can change the winners or cancel the challenge
            for 24 hours after declaring; then the result is locked. Every
            declaration and change is logged.
            <br />
            <br />
            Each winner gets the free <strong>Arena Champion</strong> badge and
            one notification. A result is the host&apos;s own declaration:
            there are no scores, rankings or leaderboards, and no prize of
            value. Fake or farmed results aren&apos;t allowed, and the same host
            can name the same person a winner at most 3 times in 7 days. Anyone
            who took part can report a challenge, and our moderators can reverse
            a result, which takes back its badges.
          </>
        ),
      },
      {
        id: "gift-animations-reduced-motion",
        q: "Do gift animations respect reduced motion? Do gifts play sound?",
        a: (
          <>
            Yes. With your device&apos;s reduce-motion setting on, gifts and
            live effects show as still pictures instead of animations. Gift
            animations are short, live effects last a few seconds, nothing
            flashes, and live effects play no sound. When you open a gift, a
            screen reader announces what was inside.
            <br />
            <br />
            Opening a gift (or previewing one in the gift marketplace) also
            plays sound, always after your tap, never on its own: a short chime
            for Common gifts, 30 seconds of sound effects for Rare, 60 seconds
            for Epic and 100 seconds of cinematic sound for Legendary. Some gifts add a sound of their own, like the Playful Kitten&apos;s meow as it jumps out of its box. Reduce
            motion doesn&apos;t turn it off, since that&apos;s a motion setting.
            Tap the speaker button on the reveal to <strong>mute</strong> it;
            the choice is remembered on that device. The sound stops as soon as
            you close the reveal, leave the app or a call starts, and your
            device&apos;s volume decides how loud it is. On an iPhone or iPad,
            gift sound follows the ring/silent switch: turn off silent mode to
            hear it. The sound is made on your device: nothing is downloaded or
            recorded.
          </>
        ),
      },
    ],
  },
  {
    id: "advertising",
    title: "Advertising",
    hideInIosApp: true,
    items: [
      {
        id: "what-yukon3t-sells",
        q: "What does YuKon3t sell?",
        // Ad purchases follow the Advertising section (hidden in the iOS app). Once the coin store is open the answer also
        // says coins are sold, so then nothing is shown in either native app. Translations use ⟦ ⟧ and ⟪ ⟫ (coin-origin.ts).
        hideInNativeApp: COIN_STORE_OPEN,
        a: (
          <>
            YuKon3t is free to use.{" "}
            {COIN_STORE_OPEN
              ? "The only things we sell are advertising campaigns for businesses and Y3T Coins. Coins are an in-app virtual currency for adults 18 and over, used to send cosmetic digital gifts to other people in the app. Coins have no cash value, can't be transferred or withdrawn, and all sales are final except where the law requires otherwise. "
              : "The only thing we sell is advertising campaigns for businesses. "}
            We don&apos;t sell physical goods or subscriptions.
          </>
        ),
      },
      {
        id: "advertise-yukon3t",
        q: "How do I advertise on YuKon3t?",
        a: (
          <>
            Go to <a href="/advertise" className="text-accent hover:underline">/advertise</a>{" "}
            — no YuKon3t account needed. Submit your company details, ad
            copy, a photo or short video, and pick how many days you want it
            to run; payment is handled securely via Stripe. Every submission
            is reviewed before it goes live, usually within one business
            day.
          </>
        ),
      },
    ],
  },
  {
    id: "inviting-friends",
    title: "Inviting friends",
    items: [
      {
        id: "invite-someone-from-phones-contacts",
        q: "How do I invite someone from my phone's contacts who isn't on YuKon3t yet?",
        a: (
          <>
            Go to Settings → Invite friends → &ldquo;Choose from
            contacts,&rdquo; or type a number. Each number shows up once,
            however many times your phone has it saved (from Google, iCloud
            or another account); a person with several numbers shows each one
            with its type (mobile, home, work). Each contact has a
            &ldquo;Text&rdquo; button and a &ldquo;WhatsApp&rdquo; button: tap
            &ldquo;Text&rdquo; to send a normal text message, or
            &ldquo;WhatsApp&rdquo; to send it on WhatsApp. On Android your
            phone may ask how to open the text; choose Messages. If WhatsApp
            says a number isn&apos;t on WhatsApp, go back and tap
            &ldquo;Text&rdquo; to send a normal text instead. The
            message always includes the App Store link (iPhone) and the Play
            Store link (Android), each on its own line, so your friend can
            tap the one for their phone and install YuKon3t directly. You
            can also use &ldquo;Share&rdquo; to send it through any app on
            your device, or just copy the message and send it yourself.
          </>
        ),
      },
    ],
  },
  {
    id: "your-account-data",
    title: "Your account and data",
    items: [
      {
        id: "signed-new-phone-computer-wheres",
        q: "I signed in on a new phone or computer — where's all my stuff?",
        a: (
          <>
            Right where you left it. Your posts, photos, videos, messages,
            Circles, and connections live on our servers, not on any single
            device — signing in with the same email or username on any
            device brings everything with it automatically. There&apos;s
            nothing to transfer or restore by hand.
          </>
        ),
      },
      {
        id: "download-copy-data",
        q: "Can I download a copy of my data?",
        a: (
          <>
            Yes — Settings → Your data → &ldquo;Export my data&rdquo; gives
            you a JSON file of everything tied to your account, free, any
            time, as a personal backup. For your security you&apos;re asked to
            confirm it&apos;s you first: your password, or, if your account
            has no password, a 6-digit code we email you.
          </>
        ),
      },
      {
        id: "difference-between-deactivating-deleting-account",
        q: "What's the difference between deactivating and deleting my account?",
        a: (
          <>
            <strong>Deactivate</strong> hides your profile and posts without
            deleting anything — signing back in with your password or email
            link reactivates it automatically. <strong>Delete</strong>{" "}
            permanently removes your profile, posts, messages, and Circles
            you own; this cannot be undone, so it asks for your password (or,
            without one, a code we email you) before it runs.
          </>
        ),
      },
      {
        id: "forgot-password",
        q: "I forgot my password.",
        a: (
          <>
            Use &ldquo;Forgot password&rdquo; on the sign-in page, then enter
            your new password twice to confirm it. You can
            also sign in with just your email link if you&apos;d rather not
            use a password at all.
            <br />
            <br />
            In the YuKon3t app, an emailed sign-in or reset link opens in
            your phone&apos;s browser for now, not in the app. To sign in
            inside the app, use your username and password. No password yet?
            Tap &ldquo;Forgot password?&rdquo; on the sign-in screen to set
            one: the link we email opens in your browser, and once
            you&apos;ve chosen a password there, come back to the app and
            sign in with it.
          </>
        ),
      },
      {
        id: "was-asked-reset-password",
        q: "Why was I asked to reset my password?",
        a: (
          <>
            As a security precaution, we asked everyone who signs in with a
            password to choose a new one. Your old password no longer signs
            you in: the first time you try it, we email a reset link to the
            address on your account. Open that link and pick a new password
            (it can&apos;t be the same as the old one), or request a fresh
            link with &ldquo;Forgot password&rdquo; on the sign-in page.
            Signing in with an email link, Google or Apple is not affected.
          </>
        ),
      },
      {
        id: "set-interests-find-specific-job",
        q: "How do I set my interests, or find a specific job or profession?",
        a: (
          <>
            Search for it in onboarding or under Settings → Edit profile →
            Interests — besides general interests, the list includes
            specific job titles and professions (like Tax Advising, System
            Administrator, or UX Designer), so you&apos;re not limited to
            broad categories.
          </>
        ),
      },
      {
        id: "need-sign-up",
        q: "What do I need to sign up?",
        a: (
          <>
            From the home page tap New here? Create account free. Enter a
            username (3–20 letters, numbers, or underscores), your email, a
            password, and your date of birth, then choose how to verify:
            an email code, or a phone number (enter it right there: pick
            your country from the list and type your number the way you
            normally would — the country code is added for you). Tap
            Create account and we send the code. You can change your username
            later from Settings.
          </>
        ),
      },
      {
        id: "languages",
        q: "Can I use YuKon3t in a language other than English?",
        a: (
          <>
            Yes. YuKon3t is available in English, Spanish, French,
            Portuguese, Arabic, German, Italian, Hindi and Swahili: the home
            page and sign-up, the whole app once you&apos;re signed in, this
            FAQ, and the emails and verification texts we send for your
            account (in Swahili, the verification text arrives in English).
            It opens in your phone or browser&apos;s language when it is one
            of the nine; to
            switch, use the Language menu at the top corner of the home page
            (below Sign in) or at the bottom of the other account screens,
            or Settings → Language once you&apos;re signed in — the choice
            is remembered on that device. In Arabic the app reads right to
            left. A few things are in English only: the legal pages (Terms, Privacy, Community Guidelines,
            Disclaimer), job titles in the interest and category lists, the
            incoming-call screen your phone itself shows, and the tools
            admins use. Notifications sent to your phone are in the language you last
            chose from a Language menu or, if you&apos;ve never chosen one, in
            your phone or browser&apos;s language (in English until you next
            open YuKon3t). A few older notices stay in English, as they were
            written. What people write appears in the language it was
            written in, with a Translate button underneath when that
            isn&apos;t your language (see &ldquo;Can I read posts and
            messages written in another language?&rdquo;).
          </>
        ),
      },
      {
        id: "translate-posts-messages",
        q: "Can I read posts and messages written in another language?",
        a: (
          <>
            Yes. When a post, comment or chat message is written in a
            language other than the one you use YuKon3t in (English,
            Spanish, French, Portuguese, Arabic, German, Italian, Hindi or
            Swahili), a Translate button
            appears under it. Tap it to read it in your language; the
            translation is labelled (for example &ldquo;Translated from
            Spanish&rdquo;) and &ldquo;Show original&rdquo; switches back.
            Nothing changes for anyone else: the person who wrote it, and
            everyone else, still see exactly what was written. To translate
            automatically instead of tapping each time, turn on Settings →
            Language → &ldquo;Auto-translate posts, comments and messages
            into my language&rdquo; (off by default); text is then
            translated as it comes into view. Translations are made by an AI
            service (OpenAI), which receives the text only when it is
            translated, and may not be perfect; links, @mentions and
            #hashtags are kept as written. A translation is saved and reused
            for anyone else reading the same text in the same language, and
            is deleted when the text is edited or deleted. Secret chats are
            never translated (their text can only be read on your device),
            and very short text, emoji, links on their own and very long
            text (over 2,000 characters) don&apos;t offer a translation.
          </>
        ),
      },
      {
        id: "sign-up-says-something-needs",
        q: "Sign-up says something needs fixing — did I lose what I typed?",
        a: (
          <>
            No. If something can&apos;t be accepted (a username that&apos;s
            taken, an email that already has an account, a phone number
            that doesn&apos;t match the country you picked), the form
            shows just the parts that need fixing, each with the reason
            underneath. Everything else you entered, including your
            password and date of birth, is kept. Fix what&apos;s shown and
            tap Create account again, or tap &ldquo;Edit all details&rdquo;
            to see the whole form.
          </>
        ),
      },
      {
        id: "verify-account-after-signing-up",
        q: "How do I verify my account after signing up?",
        a: (
          <>
            When you sign up, pick email or phone — we&apos;ll send a
            6-digit code to whichever you choose, and you enter it on the
            next screen to finish creating your account. Didn&apos;t get it
            or the code expired? Just reopen that screen and a new one is
            sent automatically, no need to hunt for a resend button (though
            one&apos;s there too if you want to trigger it yourself). If
            email is slow to arrive, use &ldquo;Use phone&rdquo; on that
            screen to verify by text instead — and if a text doesn&apos;t
            arrive, &ldquo;Use email code instead&rdquo; switches you back.
            You can also sign in at any time to pick up where you left off.
            Once you&apos;re verified, sign in and fill in your profile (name,
            country, languages and interests). A new account then opens on
            Muse, the short-video feed; Home and everything else are one tap
            away in the menu. If you opened a YuKon3t link before signing up
            or signing in, you&apos;re taken back to that page instead.
          </>
        ),
      },
      {
        id: "why-verify-human-app",
        q: "Why am I sometimes asked to verify I'm human in the app?",
        a: (
          <>
            On sign-up, sign-in and password reset we check that a real
            person is behind the request. On the web that&apos;s the
            &ldquo;Verify you&apos;re human&rdquo; tap. In the YuKon3t app,
            it can instead confirm that it is the genuine, unmodified app
            running on a genuine device, using Google&apos;s Play Integrity
            on Android and Apple&apos;s App Attest on iPhone. When that
            check passes you may not be asked to tap at all. You&apos;ll
            still see the tap if you&apos;re on the website, using a
            modified or unofficial copy of the app, a rooted or emulated
            device, or if the app can&apos;t complete the check at that
            moment. Nothing about the check is stored on your account;
            we keep only an anonymous result (passed or not, platform and
            app version) to spot abuse.
          </>
        ),
      },
      {
        id: "security-check-keeps-loading",
        q: "The security check keeps saying “Verifying…” and I can't sign in or sign up. What can I do?",
        a: (
          <>
            Before you sign in, sign up, reset a password, verify a new
            device or start a guest visit, you tap &ldquo;Verify you&apos;re
            human&rdquo; and a check from our security provider, Cloudflare,
            runs. Nothing runs until you tap. It usually takes a few
            seconds, but on a slow connection it can take up to a minute:
            after a few seconds you&apos;ll see &ldquo;Still
            verifying…&rdquo; and a <strong>Try again</strong> button, and
            if it can&apos;t finish we tell you what went wrong instead of
            leaving it spinning. Tapping Try again doesn&apos;t clear what
            you typed.
            <br />
            <br />
            Sometimes Cloudflare asks you to tap a checkbox. The page
            scrolls to it and says &ldquo;Tap the checkbox above to finish
            the security check.&rdquo; Tap it; the minute doesn&apos;t run
            while the checkbox is waiting for you.
            <br />
            <br />
            You can leave the app during the check, for example to get a
            code we emailed you, and come back: time away doesn&apos;t count
            against it, and you stay on the same screen with what you typed.
            When you&apos;re back, the check carries on, or starts again by
            itself if you were away for a while.
            <br />
            <br />
            A check you don&apos;t use expires after about 5 minutes. If you
            see &ldquo;The security check expired&rdquo;, tap
            &ldquo;Verify you&apos;re human&rdquo; again.
            <br />
            <br />
            If it keeps failing, try these in order:
            <br />
            <br />
            1. Tap <strong>Try again</strong>, or switch between Wi-Fi and
            mobile data.
            <br />
            <br />
            2. Turn off any VPN, ad blocker or content blocker, and set
            Android&apos;s <strong>Private DNS</strong> to Off or Automatic
            (Settings → Network &amp; internet → Private DNS). Some of these
            block challenges.cloudflare.com, which the check needs.
            <br />
            <br />
            3. Make sure your phone&apos;s date and time are set
            automatically.
            <br />
            <br />
            4. Update Chrome and <strong>Android System WebView</strong> from
            Google Play (the YuKon3t Android app runs on WebView), or your
            browser, then try again.
            <br />
            <br />
            Every way of signing in (password, email link, Apple) uses the
            same check, so switching method won&apos;t get around it. If the
            message says our security check isn&apos;t responding on our
            side, the problem isn&apos;t your phone: wait a few minutes and
            try again. Still stuck? Contact support and tell us what the
            message said.
          </>
        ),
      },
      {
        id: "says-account-locked-happened",
        q: "It says my account is locked — what happened?",
        a: (
          <>
            After 4 incorrect password attempts, an account locks for 24
            hours as a security measure. Resetting your password (via
            &ldquo;Forgot password&rdquo; on the sign-in page) unlocks it
            immediately — you don&apos;t have to wait out the 24 hours. If
            you&apos;re still stuck, contact support and we can send a reset
            link to your registered email directly.
          </>
        ),
      },
    ],
  },
  {
    id: "privacy-safety-trust",
    title: "Privacy, safety, and trust",
    items: [
      {
        id: "who-see-posts-profile",
        q: "Who can see my posts and profile?",
        a: (
          <>
            Control this under Settings → Privacy: your posts can be visible
            to anyone signed in, or only to your connections, and you can
            opt your profile out of Discover entirely.
          </>
        ),
      },
      {
        id: "trust-score-trust-badge",
        q: "What's a trust score / trust badge?",
        a: (
          <>
            A signal built from things like email or phone verification,
            account age, profile completeness, and activity streaks, minus
            any upheld reports against you. It&apos;s a reputation signal,
            not a background check.
          </>
        ),
      },
      {
        id: "someone-know-take-screenshot",
        q: "Will someone know if I take a screenshot?",
        a: (
          <>
            In the native Android and iOS apps, yes, in a few places: during
            a voice/video call (both of you are notified instantly), and
            when viewing someone else&apos;s post, story, direct message, or
            profile — the owner gets a notification that you took a
            screenshot. Screenshotting your own content never notifies
            anyone. This isn&apos;t available in a regular browser, since
            there&apos;s no reliable way to detect a screenshot there.
          </>
        ),
      },
      {
        id: "save-someones-profile-picture",
        q: "Can I save someone's profile picture?",
        privateAvatarsNote: true,
        a: (
          <>
            Not from within YuKon3t. Profile pictures have no save, download,
            or share option, including when you tap one to enlarge it, and
            the long-press, right-click, and drag-to-save shortcuts are
            turned off for them. In the Android app, screenshots and screen
            recordings come out black while someone else&apos;s enlarged
            profile picture is open; that isn&apos;t possible on iPhone or
            on the web, and the small pictures shown elsewhere in the app
            aren&apos;t covered. This is a deterrent, not a lock: YuKon3t
            can&apos;t prevent every screenshot or stop someone determined to
            copy what&apos;s on their screen (with another camera, for
            example), so use a profile picture you&apos;re comfortable with
            others seeing. Posts, stories, and Muse keep their own save and
            share options.
          </>
        ),
      },
      {
        id: "blocking-hides-collaborations",
        q: "What happens to collaborations when I block someone?",
        a: (
          <>
            If you block someone, or they block you, the collaborations they
            created disappear for you: they aren&apos;t on the Collab board
            or in search, their links lead to a page that can&apos;t be
            found, and you can&apos;t join, ask to join, accept an invite,
            vote in their polls or join their sessions, even if you were
            already taking part. The collaboration&apos;s group chat also
            disappears from your Messages while the block lasts: you
            can&apos;t open it, read it or send anything to it, and you get
            no notifications from it. You stay listed as a participant and
            as a member of the chat, and everything comes back if the block
            is lifted, including the messages sent in the meantime. You can
            still report the person.
          </>
        ),
      },
      {
        id: "report-someone-something",
        q: "How do I report someone or something?",
        a: (
          <>
            Use the &ldquo;⋯&rdquo; menu on a post, comment, or message, or
            the report option on a profile. Every report is triaged, and
            every action taken states a reason — see our{" "}
            <a href="/legal/guidelines" className="text-accent hover:underline">
              Community Guidelines
            </a>{" "}
            for what&apos;s enforced.
          </>
        ),
      },
    ],
  },
];

export default async function FaqPage() {
  // The FAQ is public: someone signed in goes Back to Home, a visitor to the landing page.
  const session = await auth();
  const viewOnceAvailable = isViewOnceConfigured();
  const privateChatMedia = chatMediaPrivateScope(chatMediaPrivateMode(), isChatBucketConfigured()) === "all";
  // English is the JSX above; any other language comes from its content/ module (server-side only, so the browser
  // is only ever sent the one language it shows).
  const [locale, seoLocale] = await Promise.all([getLocale(), getSeoLocaleOverride()]);
  const translated = faqContentFor(locale);
  const shows = (item: Faq) =>
    (viewOnceAvailable || !item.requiresViewOnce) &&
    (privateChatMedia || !item.requiresPrivateChatMedia) &&
    (COIN_STORE_OPEN || !item.requiresCoinStore);
  const translatedAnswer = (id: FaqId) =>
    resolveGiftsRollout(resolveCoinOrigin(translated!.items[id].a, COIN_STORE_OPEN), GIFTS_OPEN);
  const chatMediaNote = (item: Faq) => (privateChatMedia && item.privateChatMediaNote ? PRIVATE_CHAT_MEDIA_NOTE[locale] : "");
  // Structured data: the questions this page shows, in order, with the same answer text. Sections hidden in the iOS
  // app are left out, so nothing is marked up that a reader of this page might not see.
  const structuredData = faqPageJsonLd({
    url: absoluteUrl(localizedSeoPath("/faq", seoLocale)),
    locale,
    entries: sections
      .filter((section) => !section.hideInIosApp)
      .flatMap((section) => section.items.filter((item) => shows(item) && !item.hideInNativeApp))
      .map((item) => ({
        question: translated?.items[item.id].q ?? item.q,
        answer: [
          translated ? faqMarkupToText(translatedAnswer(item.id)) : reactNodeToText(item.a),
          item.privateAvatarsNote ? PRIVATE_AVATARS_NOTE[locale] : "",
          chatMediaNote(item),
        ]
          .filter(Boolean)
          .join("\n\n"),
      })),
  });
  return (
    <div className="mx-auto max-w-2xl px-4 py-14">
      <JsonLd data={structuredData} />
      <BackButton fallbackHref={session?.user ? "/home" : "/"} />
      <h1 className="font-display text-3xl font-semibold">{translated?.heading ?? heading}</h1>
      <p className="mt-2 text-sm text-foreground-soft">
        {translated?.intro ?? (
          <>
            Everything you need to find your way around YuKon3t. Can&apos;t find
            an answer here? Reply to any moderation email, or reach out through
            the report flow on the relevant page.
          </>
        )}
      </p>

      <div className="mt-10 space-y-10">
        {sections.map((section) => {
          const block = (
            <section key={section.hideInIosApp ? undefined : section.id}>
              <h2 className="font-display text-xl font-semibold text-teal">
                {translated?.sections[section.id] ?? section.title}
              </h2>
              <div className="mt-3 space-y-2">
                {section.items
                  .filter(shows)
                  .map((item) => {
                  const entry = (
                  <details
                    key={item.id}
                    id={item.id}
                    className={`${ACCORDION_GROUP} ${ACCORDION_CARD} scroll-mt-24 p-4 open:shadow-sm`}
                  >
                    <summary className={`cursor-pointer list-none ${ACCORDION_LABEL} marker:content-none`}>
                      <span className="flex items-center justify-between gap-3">
                        {translated?.items[item.id].q ?? item.q}
                        <AccordionIndicator />
                      </span>
                    </summary>
                    <div className="mt-2 text-sm leading-relaxed text-foreground-soft">
                      {translated ? <FaqAnswer text={translatedAnswer(item.id)} /> : item.a}
                      {item.privateAvatarsNote && (
                        <>
                          <br />
                          <br />
                          {PRIVATE_AVATARS_NOTE[locale]}
                        </>
                      )}
                      {chatMediaNote(item) && (
                        <>
                          <br />
                          <br />
                          {chatMediaNote(item)}
                        </>
                      )}
                    </div>
                  </details>
                  );
                  // Nothing about buying is drawn inside the native apps (HideInNativeApp checks the platform).
                  return item.hideInNativeApp ? <HideInNativeApp key={item.id}>{entry}</HideInNativeApp> : entry;
                })}
              </div>
            </section>
          );
          return section.hideInIosApp ? (
            <HideInIosApp key={section.id}>{block}</HideInIosApp>
          ) : (
            block
          );
        })}
      </div>
    </div>
  );
}
