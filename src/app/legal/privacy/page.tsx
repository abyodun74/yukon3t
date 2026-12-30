import type { Metadata } from "next";
import { absoluteUrl } from "@/lib/seo";
import { isChatBucketConfigured, isViewOnceConfigured } from "@/lib/storage";
import { chatMediaPrivateMode, chatMediaPrivateScope } from "@/lib/chat-media-flag";
import { HideInNativeApp } from "@/components/hide-in-native-app";
import { coinStorePubliclyOpen, giftsOpenToEveryone } from "@/lib/coin-store";

const title = "Privacy Policy | YuKon3t";
const description =
  "YuKon3t's Privacy Policy: what we collect, how we use it, your data rights, retention, cookies and security. We never sell your personal data.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  // The one address search engines should index, whatever query string a link added (src/lib/seo.ts).
  alternates: { canonical: absoluteUrl("/legal/privacy") },
  openGraph: {
    type: "website",
    url: "/legal/privacy",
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

export default function PrivacyPage() {
  // The coin store text below appears only once coins can really be bought (COIN_STORE=all and gifts open to everyone).
  const coinStoreOpen = coinStorePubliclyOpen();
  // Gifts open to every member (GIFTS_OPEN=all): the "Gifts and challenges" item then stops saying they are rolling out.
  const giftsOpen = giftsOpenToEveryone();
  // Only claimed while it is true: new chat media goes to the private chat bucket (CHAT_MEDIA_PRIVATE=all with the
  // bucket set up; CLAUDE.md "Private chat media"), like the view-once paragraph below.
  const privateChatMedia = chatMediaPrivateScope(chatMediaPrivateMode(), isChatBucketConfigured()) === "all";
  return (
    <div className="mx-auto max-w-2xl px-4 py-14 text-sm leading-relaxed">
      <h1 className="text-2xl font-semibold">Privacy Policy</h1>
      <p className="mt-2 text-xs text-foreground-soft">Last updated: December 30, 2026</p>

      <p className="mt-4 text-foreground-soft">
        YuKon3t is operated by Motiff Core Holdings, a Delaware company,
        which is the data controller for the personal information described
        below (&quot;Motiff Core Holdings,&quot; &quot;we,&quot;
        &quot;us&quot;). This Privacy Policy explains what information we
        collect when you use YuKon3t, why we collect it, and the rights you
        have over it. We collect the minimum needed to run a global,
        trust-based social platform, and we never sell your personal data.
      </p>

      <h2 className="mt-8 font-semibold">1. Information we collect</h2>
      <p className="mt-2 text-foreground-soft">We collect:</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-foreground-soft">
        <li><b>Account information</b>: email address, optionally a username and password (stored as a salted hash, never in plain text), date of birth (used to confirm you meet our minimum age requirement and, unless you turn &ldquo;Share my birthday&rdquo; off, to remind your connections and members of your Circles of your birthday by its day and month only, including a birthday card those same people see on your profile on the day itself — your date of birth is never shown on your profile, and the year and your age are never shown to anyone; given at sign-up or when completing your profile, or, for an account that doesn&apos;t have one, added once under Settings &rarr; Privacy &rarr; Birthday, and not changeable afterwards), display name, bio, country, languages, interests, and profile picture.</li>
        <li><b>Content you create</b>: Circle and Channel posts, Collab Board listings, direct messages, 24-hour Stories (including reactions, likes and replies to them), reports you file, and any photos or short videos you upload, with the options you pick for a post such as its colored background or video frame and its built-in music track (we store only which one).</li>
        <li><b>Muse comments</b>: the comments and replies you write on a Muse (text, a GIF picked from GIPHY, or both), which comment a reply answers, and which comments and replies you like. Everyone who can see the Muse sees its comments and replies and how many people liked each one, not who liked it. The emoji you used recently in the comment picker are kept only on your device, not on our servers.</li>
        <li><b>Connection &amp; activity data</b>: Circles and Channels you join, connection requests, intent tags you select, streaks, event replies (whether you answered Going or Maybe, and when), trust score signals (account age, verification status, report history).</li>
        <li><b>Poll votes</b>: if you vote in a poll in a Circle or on a Collab Board, we store which option(s) you picked, so you can change or withdraw your vote. Everyone else, including the poll&apos;s creator and the Circle&apos;s or collaboration&apos;s admins, sees only how many people picked each option, never who voted for what. Your vote is deleted when you withdraw it, when that option or the poll is deleted, or when your account is deleted; polls you created are deleted along with your account.</li>
        <li><b>Cipher Quest</b>: for a Circle playing a Cipher Quest (a cooperative puzzle game for its members), we store only the Circle&apos;s shared progress: which quest, which level it is on, and when it started, last changed and was finished. We do not store who started it, who answered, what anyone typed or how many tries anyone made, and there are no scores, rankings or prizes. Which clue each member sees is worked out from when they joined the Circle, not stored. To slow down guessing, each answer counts against short-lived rate-limit counters (one per person, Circle and level, and one per Circle) that run for an hour; only while our rate-limit service is unavailable are they kept instead as hashed counters in our database, deleted within two days. The quest&apos;s progress is deleted with the Circle.</li>
        <li><b>Lost in Translation</b>: when two connected people play this cooperative word game in their one-to-one chat, we store only their shared progress as a pair: the two accounts, which level they are on, which of the game&apos;s words they have found together, and for each game the words drawn for it, which round it is on, whether it is open, finished or ended, and when it started, last changed and ended. Starting a game sends an ordinary chat message (the game card), stored and handled like any other message. We do not store who answered, what anyone typed or how many tries anyone made, and there are no scores, rankings or prizes; each player is shown only their own clues, in the language they use the app in. To slow down guessing, each answer counts against short-lived rate-limit counters (one per person and round, and one per pair) that run for an hour; only while our rate-limit service is unavailable are they kept instead as hashed counters in our database, deleted within two days. A game is deleted with its card message (including when the card is deleted for everyone), and a pair&apos;s progress is deleted when either account is deleted.</li>
        <li><b>Games</b>: when you play on the Games page on your own (Sudoku, Memory Pairs, Merge, Jigsaw, Blackjack, and Four in a Row, Tic-Tac-Toe, Chess, Pool, Snooker, Word Tiles, Penalty Shootout, Ghost Racing and Bowling against the computer), we store only your own progress: which game, which of its puzzles or games you have cleared (each counted once), and when your progress started and last changed. Which levels are open to you is worked out from that. We do not store your moves, times or attempts, nothing about it is shown to anyone else, and there are no scores, rankings or prizes (Word Tiles counts points, Penalty Shootout goals, Blackjack hands and Bowling pins, but only inside each game to decide it; we never store them). Blackjack is never played for money or for anything else: there is nothing to buy, collect or keep, and it has no link to anything sold in the app. When you finish, what you played is sent to our server to be checked: a whole Sudoku board, compared with the puzzle&apos;s solution; for Memory Pairs, the order of the cards you turned over; for Merge, the directions of your moves; for Jigsaw, each piece you tried and the space you tried it in, in order (its pictures are drawn on your device from the game&apos;s code: no picture is downloaded or uploaded); for Four in a Row against the computer, the columns you dropped your discs into; for Tic-Tac-Toe against the computer, the squares you marked; for Chess against the computer, the moves you made (each as the square a piece moved from and to); for Pool and Snooker against the computer, each of your shots (its direction, strength and spin as whole numbers, and where you put the cue ball when you had it in hand); for Word Tiles against the computer, each of your turns (the tiles you placed with their squares and letters, the tiles you swapped, or a pass); for Penalty Shootout against the computer, your choice on each kick (where you aimed, the strength and the curl as small whole numbers, or where you dived in goal); for Blackjack, your choice on each hand in order (take a card, stand or double), which our server deals again from the round&apos;s code (the cards are shuffled the same way every time from that code) to check that you took the round; for Bowling against the computer, each of your throws (where you stood, your aim, the strength and the curve, as small whole numbers), which our server rolls again through the same lane physics, together with the computer&apos;s throws (worked out the same way every time from the game&apos;s code, never by time), to check that you finished with more pins than the computer; for Ghost Racing against the computer, your run as its controls on every step of the game (60 a second: which way and how hard you steered, and whether you accelerated, braked or neither, as small whole numbers in a compact list), which our server drives again through the same car and track simulation, together with the computer&apos;s ghost car (worked out the same way every time from the race&apos;s code, never by time), to check that you crossed the line first; the same replay checks that the run wasn&apos;t steered entirely by the &ldquo;Assisted run&rdquo; controller and that its steering is what the game&apos;s controls can produce (no more than 30 changes a second), and nothing about that is kept. A Ghost Racing race&apos;s time is shown only on your device, inside that race, and is never stored unless you share the run (see &ldquo;Ghost Racing runs you share&rdquo; below); an &ldquo;Assisted run&rdquo; (the car steering itself) is never sent. Penalty Shootout played by two people on one device is never sent to us or saved anywhere, and it never changes your progress; its clubs and players are invented. Its crowd sound is made on your device; nothing is recorded or sent. Bowling played by two to four people on one device is likewise never sent to us or saved anywhere and never changes your progress; it shows only which player took that one game. Bowling&apos;s 3D lane is drawn on your device; nothing is downloaded for it. Word Tiles checks words against the public-domain ENABLE English word list, which is part of the app itself: looking a word up never sends it anywhere. Our server replays a Memory Pairs, Merge, Jigsaw, Four in a Row, Tic-Tac-Toe, Chess, Pool or Snooker, Word Tiles or Penalty Shootout game from its start to check it (for Four in a Row, Tic-Tac-Toe, Chess, Pool, Snooker, Word Tiles and Penalty Shootout, against the same computer opponent, which works out its moves the same way every time and never by time; for Pool and Snooker, through the same table physics). Each Memory Pairs, Merge, Jigsaw, Four in a Row, Tic-Tac-Toe, Chess, Pool, Snooker, Word Tiles, Penalty Shootout, Ghost Racing, Blackjack or Bowling game also comes with a sealed code from our server, saying which game it is, whose it is and when it was handed out; it is kept only on your device with that game and sent back with it, so our server can check that the game is really yours and wasn&apos;t sent sooner than it could have been played, and after about a week it can no longer be used. What is sent is checked, not kept. To keep checking within reasonable limits, each check counts against a short-lived rate-limit counter for your account that runs for an hour; only while our rate-limit service is unavailable is it kept instead as a hashed counter in our database, deleted within two days. A Sudoku, Memory Pairs, Merge, Jigsaw, Chess, Pool, Snooker, Word Tiles or Penalty Shootout game you haven&apos;t finished is kept only on your device (see Section 10); so is a Bowling game against the computer you haven&apos;t finished, together with your own highest Bowling total at each level, which only you see; a Four in a Row or Tic-Tac-Toe game against the computer, or a Blackjack round, isn&apos;t saved anywhere until it is finished (only its check, as described above, happens then). Your progress is included in your data export and deleted with your account.</li>
        <li><b>Ghost Racing runs you share</b>: after a Ghost Racing race you can share your finished run with your connections, or to a Circle or Collab you belong to, so others can race it as a see-through ghost car on their own device (nothing is live and nobody is told when someone races it). For each shared run we store who shared it, where (your connections, or which Circle or Collab), which track, the run itself (its controls on every step, as above), its finish as a count of the game&apos;s steps, and when it was shared or last replaced; one run per person, place and track (your connections, each Circle and each Collab are separate places; sharing again replaces it). Before saving it, our server checks its sealed code and plays the run through the simulation to make sure it really finishes. It is shown (as your display name and the track, never with a time) only to the people who may see it at that moment, checked every time it is listed or raced: for a run shared with your connections, everyone who has an accepted connection with you at that time (so someone who connects with you later can also see a run you shared before, and someone who is no longer connected with you, for example because one of you blocked the other, stops seeing it); for a run shared to a Circle or Collab, its current members, only while you are still a member. In every case your account must be active and verified and there must be no block between you; someone who has hidden their chat with you doesn&apos;t see it until they unlock their hidden chats. Someone who races it gets the run and its finish, to decide that one race on their device; the outcome is never sent back or stored, totalled or ranked, and it never changes anyone&apos;s progress. You can delete your shared run at any time; it is included in your data export (with where you shared it: your connections, or the Circle&apos;s or Collab&apos;s ID) and deleted with your account or, for a run shared to a Circle or Collab, with that Circle or Collab. Each share, list and race counts against short-lived rate-limit counters for your account (sharing, only while our rate-limit service is unavailable, as a hashed counter in our database, deleted within two days).</li>
        <li><b>Games with someone</b>: Four in a Row, Tic-Tac-Toe, Chess, Pool, Snooker, Word Tiles and Bowling can also be played with another member of a Circle or Collab you both belong to, or with one of your accepted connections. For each such game we store which game it is, who invited whom, for Tic-Tac-Toe the level the person inviting chose (Beginner, Intermediate or Expert, which sets the size of the board; a game started with &ldquo;Play again&rdquo; or &ldquo;Next game&rdquo; keeps it), for Bowling whether it is a full game or a quick game (three throws each, the pins added up, always a single game; a game started with &ldquo;Play again&rdquo; keeps it), in which Circle or Collab (or that it is a game between connections), whether and when it was answered, every move in order (in Four in a Row the column each disc was dropped into; in Tic-Tac-Toe the square each mark was put in; in Chess the square each piece moved from and to; in Pool and Snooker each shot&apos;s direction, strength, spin and, with the cue ball in hand, where it was placed, which our server plays through the table physics to decide what happened and whose turn it is; in Word Tiles the tiles each player placed, the tiles each swapped, and passes; in Bowling each throw as the player aimed it (where they stood, the aim, the power and the curve), which our server releases with a small random wobble and plays through the lane physics to decide which pins fall and whose turn it is), whose turn it is, how it ended (a line of discs or marks: four in a row in Four in a Row, and in Tic-Tac-Toe three or four in a row depending on the level; checkmate, the 8-ball or the final black potted, or potted early or with a foul, a Word Tiles game finished with more points, a Bowling game finished with the higher total, a draw, a resignation, no move for a week, or a game that could no longer go on) and, for that game only, which player took it (or stayed after the other resigned), plus when each player last looked at it (used only so we don&apos;t send a &quot;your turn&quot; notification to someone who is already watching). Both players can see that game: the other player&apos;s display name, the Circle&apos;s or Collab&apos;s name (or that it is a game between connections) and every move. In Word Tiles there is also hidden information: for each game our server keeps a random secret from which it deals the tiles, and it holds both racks and the order of the bag; each player is sent only their own tiles, how many tiles are left in the bag and on the other rack, and the points of that one game (worked out from the moves, not stored); the other player sees a swap only as how many tiles were swapped, and the secret never leaves our server. Once the game is over, both racks left are shown to both players. In Bowling our server also keeps a random secret for each game, from which it draws the small wobble added to every throw; the secret never leaves our server, and both players see every throw as it was really released. When a game ends with a result, either player can start another with &ldquo;Play again&rdquo;: that creates a new game between the same two people in the same Circle or Collab (or again between connections), stored like any other game plus a note of which game it followed; nothing else is stored. An invite between two people can also be for a &ldquo;Best of three&rdquo; (up to five games, until one of you has taken two): its first game is marked as the first of a best of three, and each later game (started with &ldquo;Next game&rdquo;) stores its number and which game started that best of three. How many games each of you took is worked out from those games whenever it is shown, never stored. Apart from that, nothing is added up across games: no scores, totals, ratings or rankings are kept (a Word Tiles game shows its own points, and a Bowling game its own two totals, only while you look at that game), and these games never change your own progress. An invite sends the other person an in-app notification and a phone or browser notification, and so does a move, when it is their turn and they aren&apos;t looking at the game, and so does resigning (telling the other player the game is theirs); never across a block, and to someone who has hidden their chat with you only as a neutral notification. Both are on by default and can be turned off under Settings &rarr; Notifications &rarr; &ldquo;Game notifications&rdquo;; we store that choice with your account (it is included in your data export), and with it off you get neither the in-app nor the phone or browser notification for game invites, moves and resignations, while the games themselves work as before. Each invite, move and answer counts against short-lived rate-limit counters for your account (invites also per person invited, kept for up to a day; only while our rate-limit service is unavailable are the invite counters kept instead as hashed counters in our database, deleted within two days). These games are included in your data export.</li>
        <li><b>Word Tiles group games</b>: Word Tiles can also be played by 3 or 4 members of one Circle or Collab. For each group game we store which space it is in, who started it (the host), who was invited, each person&apos;s answer and when (in, said not now, didn&apos;t answer within a day, or left the game), when each person last looked at it (only so we don&apos;t send a &quot;your turn&quot; notification to someone who is watching), the turn order our server drew at random when it started, every turn in order (the tiles placed, the tiles swapped, passes, and when a player left), whose turn it is and how it ended (the most points, everyone else left, or a game that could no longer go on because of a block between two players). As in a game for two, our server keeps a random secret from which it deals the tiles and holds every rack and the order of the bag: each player is sent only their own tiles, how many tiles every player holds and how many are left in the bag, and each player&apos;s points in that one game (worked out from the turns, not stored); a swap is shown to the others only as how many tiles, the secret never leaves our server, and every rack left is shown to the players only once the game is over. Everyone invited sees the names of the others invited and their answers. A player who leaves (or doesn&apos;t play for a week while it is their turn, or is no longer a member of the space, or whose account is deleted) has their tiles put back into the bag and the game goes on without them; if the host&apos;s account is deleted while the game is going on, another player becomes the host so the game isn&apos;t lost. Invites, &quot;your turn&quot; notifications and a notice to each player when the game starts (naming who goes first) follow the same rules and the same &ldquo;Game notifications&rdquo; switch as games for two. A block between two invitees is never shown to anyone: the one who blocks leaves the game, or the later of the two to accept is not let in, as if they had said not now. Your data export includes each group game you were part of with your own status and place in the turn order and the turns as everyone saw them (a swap as how many tiles), without naming the other players and never with anyone&apos;s tiles.</li>
        <li><b>Circle events</b>: if you claim an item on a Circle event&apos;s &ldquo;who&apos;s bringing what&rdquo; list, we store that you claimed it, and everyone who can see the event sees your name next to that item. The claim is removed when you let the item go, when the event&apos;s organizer unassigns or removes it, when the event is deleted, or when your account is deleted. If you make a Circle event repeat, we keep its text, place and schedule so the next dates can be posted under your name automatically, until the repeat ends or is stopped, or you leave the Circle; it is deleted with the Circle or your account. When an organizer sends a reminder to people who haven&apos;t replied, we record when it was sent so it can be sent at most once every 12 hours. When an organizer cancels or reschedules an event, we store when, the optional reason they give (shown on the event to everyone who can see it) and, for a new time, the time it was moved from; these are deleted with the event.</li>
        <li><b>Event organizer tools</b>: when an organizer posts an update about a Circle event, we store its text, who posted it, when, when it was last edited, and how many people were notified; it is shown on the event to everyone who can see it and sent as a notification to the people who answered Going or Maybe. Its author can edit it and any organizer of the event can delete it: a deleted update&apos;s text is erased at once and we keep only that an update was sent and when (so the daily limit still holds), until the event or the organizer&apos;s account is deleted. If an organizer marks you as having attended an event (attendance check-in), we store that you attended, whether you had replied beforehand, which organizer marked you and when; only the event&apos;s organizers can see it, and it is deleted when they untick you, when the event is deleted, or when your account is deleted. Organizers can export a spreadsheet (CSV) of an event they organize containing, for each person who answered Going or Maybe, attended or claimed a &ldquo;who&apos;s bringing what&rdquo; item, only their display name, username, their answer and when they gave it, whether they attended and the items they claimed (never an email address, phone number or other account details, and nobody blocked either way with the organizer). Once an organizer saves an export, that copy is outside YuKon3t and under the organizer&apos;s control. Your own event replies, attendance records, claimed items and the organizer updates you wrote are included in &ldquo;Export my data&rdquo;.</li>
        <li><b>Gifts and challenges</b> {coinStoreOpen ? (giftsOpen ? "(paid gifts are sent with Y3T Coins)" : "(gifts are rolling out gradually; paid gifts are sent with Y3T Coins)") : giftsOpen ? "(nothing about them is sold for money: paid gifts are sent with Y3T Coins, which YuKon3t grants)" : "(gifts are rolling out gradually and are not yet available to everyone; nothing about them is sold for money: paid gifts are sent with Y3T Coins, which YuKon3t grants)"}: for each gift sent, who sent it, who received it, the optional note (up to 140 characters), where it was sent from (a profile, a 1:1 chat or a live stream), its status (delivered, opened, hidden by you, or removed by a moderator) and when each of those happened, plus an internal record of which gift was given and when. For gifts you receive, which items you own and, for a numbered gift, its number; the frame and badge you choose to wear; and the gifts you pin to your profile showcase. Your gift settings: who can send you gifts, whether you allow connection-anniversary suggestions, and whether you allow Culture occasion suggestions. Occasions you choose to share about yourself (graduation, new job, achievement or milestone): only the kind, when you shared it and, if you removed it, when. For challenges: the title and optional details, who put it up and where (a Circle or a live stream), who joined and when, the winners, who declared them and when, until when they can be changed, and whether, when and by whom it was cancelled; each declaration, change and cancellation is also recorded in our audit log (by ID only, without the title or anyone&apos;s name). For Y3T Coins: your coin balance and a record of each change to it (coins granted to you by YuKon3t, with the admin who granted them and their reason, which only our admins see; coins spent on a gift, with the gift and how many; and coins returned for a gift that couldn&apos;t be delivered), plus the gifts you mark as favorites in the gift marketplace. We also store the notifications these send (a gift received, a challenge win). &ldquo;Export my data&rdquo; includes your own gifts and challenges as the app shows them to you: the gifts you sent (with the recipient&apos;s name, the note you wrote and their status as you could see it), the gifts you received (with the items, any number and whether it was hidden or removed; the sender is named only as your Gifts area names them), the items you wear and pin, your gift settings, the occasions you shared, the challenges you put up, joined or won, and your Y3T Coin balance and coin history (the kind, amount and date of each change). It never names anyone blocked either way with you, and leaves out gifts tied to a hidden chat unless your hidden chats are unlocked.</li>
        {coinStoreOpen && (
          <HideInNativeApp>
            <li><b>Coin purchases</b>: if you buy Y3T Coins on our website, we store a record of each purchase tied to your account: which pack, the amount and currency, when, its status (processing, paid, refunded, under review or not completed), the coins credited or taken back, and Stripe&apos;s payment and session identifiers. Stripe receives your email address (for your receipt) and collects your payment details and, where tax applies, the address it needs to calculate sales tax or VAT; we never receive or store your full card number. If you delete your account, the sale record is kept without a link to you for as long as tax, accounting and fraud-prevention rules require.</li>
          </HideInNativeApp>
        )}
        <li><b>Secret chat keys and messages</b>: if you set up secret chats, we store your public encryption key and a copy of your private key that is encrypted with your recovery passphrase, which we cannot read or reset. The text of messages in a secret chat is encrypted on your device before it is sent; we store only the encrypted form and cannot read it. Photos, videos, and voice notes sent in a secret chat are not encrypted. When you report a message from a secret chat, the text of that message is shared with our moderators.</li>
        <li><b>Notification data</b>: if you enable push notifications, a device push token (a web push subscription, or, on the Android and iOS apps, a Firebase Cloud Messaging token) used only to deliver notifications like calls, messages, and event reminders to your device. In the mobile apps, the app&apos;s version and build number and your device&apos;s platform (Android or iOS) are stored with that token, used only to tell people on an older version that an app update is available or required.</li>
        <li><b>Call &amp; live session data</b>: metadata needed to connect a 1:1 call or a Collab live session (who&apos;s in the room, timing). If a live session&apos;s host turns on cloud recording, the recording itself is stored as described in Section 4. When the host or a co-host of a live stream invites someone to join them on stage, we store who invited whom, when, and whether the invite was accepted, declined, cancelled or expired; it is kept with that live stream&apos;s record and deleted with it or with either account. If you decline a 1:1 call with a quick reply (&ldquo;I&apos;m in a meeting&rdquo;, or a short reply of your own), the reply is sent to the caller as an ordinary chat message from you and is also kept with that call&apos;s record, so the caller&apos;s screen can show it as the call ends; it is deleted with the call record. Calls are not recorded, scanned or reviewed by us, and our moderators and administrators have no way to join or listen to a 1:1 call.</li>
        <li><b>Product usage events</b>: a small number of key lifecycle events tied to your account — for example sign-up, sign-in, a post created, a connection requested or accepted, a message sent, a call started, a circle joined or created, or a puzzle started or solved on the Games page (only which game and level) — used to keep the service reliable and to understand how features are used. We also record which days you have the app open (the date only), to measure how many people come back.</li>
        <li><b>Technical data</b>: IP address and basic request metadata (used for rate limiting and abuse prevention), session cookies, your theme preference cookie, and your device&apos;s time zone setting (recorded while you use the app and updated when it changes, used only for birthdays and public-holiday reminders: to deliver birthday reminders at midnight in your own time zone, to show the birthday card on your profile for your own birthday day, and to deliver public-holiday reminders in the morning in your own time zone). When uploading a photo or video fails, the app records a short technical note about the failure in our product analytics and our error-reporting tool (see PostHog and Sentry in Section 4): where it happened (a post, a Story or something shared in from another app), which step failed, the error code, the kind of file and its type when it is a common one, its approximate size and length in broad ranges, which try it was, and whether you were on Android, iPhone or the web. When a post takes too long and is stopped, the note also says how far it had got (for example sending the video, or creating the post), roughly how long it ran compared with the time allowed, whether the app was in the background meanwhile and for roughly how long, whether your device reported being online, and whether the app was paused by your phone. It never includes the file, its name, its contents, a link to it or where it is stored; in our product analytics it is linked to your account ID like other analytics events. Our product analytics are configured not to use your IP address to determine your location. If enabled, our product analytics provider (see PostHog in Section 4) also receives usage data and screen recordings of how you use YuKon3t.</li>
        <li><b>Posts waiting to send</b>: if you post while you have no signal, the post (its text and the photos, videos or sound you attached) is saved in your device&apos;s own storage (the app&apos;s or your browser&apos;s) until it can be sent, so it can go out when you are back online or reopen the app (or, in our Android app from version 1.31, in the background; see below). The post is not published, and not created on our servers, until it is sent; photos, videos or sound you attached may be uploaded to our storage first, while it waits, but they are not shown anywhere until the post is created. The saved copy is kept on that device for at most 7 days if it cannot be sent, and you can discard it yourself at any time; clearing the app&apos;s or browser&apos;s data also removes it. It stays on the device if you sign out, and is only sent for the account that saved it.</li>
        <li><b>Background sending in the Android app</b>: in our Android app from version 1.31, a post waiting to send (a Story, Muse, post, Circle post, Collab or something shared in from another app) keeps sending after you swipe the app away, using Android&apos;s background work. While it sends, Android shows a notification (&ldquo;Sending your post&rdquo;, then &ldquo;Post sent&rdquo;, or &ldquo;Couldn&apos;t send your post&rdquo; if sending fails); Android requires it for transfers that run in the background. Sending stops if you force stop the app, and resumes when you open it again. The photos, videos or sound handed to background sending are kept in the app&apos;s private storage on your device until the post is sent, cancelled, or the sending permission below expires (after 12 to 36 hours); the post then goes back to waiting in the app&apos;s normal queue described above, which drops a post still unsent after 7 days. Files left over from a hand-off that never finished are removed after about 24 hours. To send while the app is closed, the app keeps a limited, time-limited sending permission (a token) in its private storage. It is tied to your account, expires on its own 12 to 36 hours after it was issued, and can only be used to upload files for and create a small number of posts (Stories, Muses, posts and Collabs); it cannot read your account, messages or anything else. We withdraw it when you sign out, change or reset your password, or your account is deactivated or suspended. On our website, on iPhone and in older versions of the app, a post waiting to send only goes out while the app or page is open.</li>
        <li><b>Android background permissions</b>: our Android app declares Android&apos;s foreground-service permissions, which let it keep running in the background while it shows a notification. The phone-call and microphone type is used only during a voice or video call, to keep the call and its audio running while the app is in the background (the ongoing notification has a Hang up button); it does not let the app use your microphone outside a call. The data sync type is used only for background sending of posts, as described above.</li>
        <li><b>Guest preview</b>: if you use &ldquo;Explore YuKon3t as a guest&rdquo; (yukon3t.com/try) without an account, we create no profile for you and ask for no email, password or other details. Your browser gets a temporary session cookie that ends on its own after at most 2 hours (or sooner, if we switch guest preview off). Every guest uses the same shared, read-only guest identity, so nothing a guest does is tied to them personally, and a guest can&apos;t post, message, react or change anything. To stop abuse, your IP address is used for rate limiting exactly as described under Technical data (counters that expire on their own; the guest start counter after 1 hour), and the Cloudflare Turnstile check may run. We record that a guest visit started, with the short tag in the link you followed (for example &ldquo;reddit&rdquo;) but not your IP address; these counts are kept like our other usage counts. Guest visits are never screen-recorded by our product analytics provider and are not identified to it; it may still receive the pages a guest opens, as it does for signed-out visitors.</li>
        <li><b>Communications</b>: if you contact us for support or to appeal a moderation decision.</li>
        <li><b>Advertiser information</b>: if you book a paid ad placement, we collect the company name, contact name, and contact email you submit, along with the ad creative (headline, body text, image or video, and destination link).</li>
        <li><b>Device contacts</b>: only if you use the &quot;Invite from contacts&quot; feature — read from your device to show which of your contacts to invite. This list is never uploaded to or stored on our servers; it&apos;s discarded the moment you leave that screen.</li>
      </ul>
      <p className="mt-2 text-foreground-soft">
        We do not require or knowingly collect government ID or precise
        geolocation. Members do not need to provide any payment information
        to use YuKon3t socially.{" "}
        {coinStoreOpen
          ? "The payments we process are from advertisers booking paid ad placements and, on our website, from members who buy Y3T Coins, handled by Stripe as described below. We never see or store your full card number."
          : "The only payments we process are from advertisers booking paid ad placements, handled by Stripe as described below. We never see or store your full card number. Digital gifts and Y3T Coins are not sold: paid gifts are sent with coins that YuKon3t grants, and no payment information is collected for gifts or coins."}
      </p>

      <h2 className="mt-8 font-semibold">2. How we use your information</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-foreground-soft">
        <li>To create and operate your account, and to authenticate sign-ins via emailed magic links or, if you choose, a username and password.</li>
        <li>To confirm you meet our minimum age requirement before your account is created.</li>
        <li>To operate core features: Circles, Channels, Collab Boards, Stories, Discover matching, connections, messaging, and voice/video calls and live sessions.</li>
        <li>To order Home and Muse. By default each shows a fresh mix every 15 minutes, with newer posts and videos more likely near the top, and with what was posted since the mix began and your own posts from the last 24 hours on top. The mix is worked out only from your account ID, which feed or Home section it is, the current time and each post&apos;s own publication time. It does not use what you view, like, watch or search for, and we record nothing new about you to make it. Turning on the &ldquo;Latest&rdquo; switch at the top of Home or Muse shows newest first instead; that choice is kept in a cookie on your device (see section 10).</li>
        <li>To let a Circle&apos;s owner invite that Circle&apos;s members to a private collaboration: being a member of a Circle means its owner can send you a collaboration invite even if you aren&apos;t connected, which you can decline.</li>
        <li>To let the organizer or a co-admin of a private collaboration, when they start its live session, notify the collaboration&apos;s participants that the session is live and invite the members of Circles they created (the same collaboration invite described above, which you can decline).</li>
        <li>To let a Circle&apos;s owner or co-admins invite you to join it, whether the Circle is public or private: if you&apos;re connected with one of them, they can send you an invite to that Circle, which you can decline. When you join a Circle, its owner and co-admins are notified (if you accepted an invite, the admin who sent it is told it was accepted). A private Circle is shown only to its members: its name, picture, description, member list and everything posted in it are hidden from everyone else, except that a person with a pending invite sees its name, picture and description so they can decide. Our administrators can still review any Circle to enforce our Community Guidelines.</li>
        <li>To deliver push notifications you&apos;ve enabled, such as incoming calls, new messages, and event reminders.</li>
        <li>To let people who use Discover know when someone new joins: shortly after you finish setting up your profile and verify your account, if your profile is shown in Discover and your posts are public, other users may get a notification with your name and profile picture saying you just joined, linking to your profile. This happens once, never to anyone you&apos;ve blocked or who has blocked you, and not at all if you turn off &ldquo;Show my profile in Discover&rdquo; first. You can stop receiving these notices about others under Settings &rarr; Notifications. We record when your profile was completed, whether you were announced, and when you were last sent such a notice.</li>
        <li>To let your connections and members of your Circles know it&apos;s your birthday, unless you turn this off: &ldquo;Share my birthday&rdquo; under Settings &rarr; Privacy is on by default, with your connections and members of your Circles (since November 10, 2026; before that it was off unless you turned it on). You can change it there at any time to your connections only, members of your Circles only, or Off. It only applies from age 18 and when your date of birth is on your account. What is shared is only the day and month of your birthday, never the year or your age. On the day, each of those people gets one quiet notification (no sound or vibration) at midnight in their own time zone, with your name and profile picture saying it&apos;s your birthday today, which also appears in their notifications list, and can send you a birthday wish, which reaches you as a direct message from them. For the whole of your birthday in your own time zone, those same people also see a birthday card from YuKon3t at the top of your profile saying it&apos;s your birthday today (with a button to send you a wish once their reminder has arrived), and you see a greeting there; the card is worked out each time the profile is opened, not stored or posted to any feed, and it never shows the date, the year or your age. Nobody you&apos;ve blocked or who has blocked you is reminded, and in a private Circle only its members are. You get one notification summing up the wishes instead of one per wish. Accounts switched on by this change get a one-time notice saying so, with a link to the setting. Setting it to Off stops future reminders; reminders already sent aren&apos;t recalled. We record which reminders were sent and which wishes were sent (who, and in which year) so each is sent only once.</li>
        <li>To remind you of public holidays in your country, unless you turn this off: on the morning of a public holiday or a well-known national day (such as Independence Day or Workers&apos; Day) of the country on your profile, you get one quiet notification (no sound or vibration) saying so, at around 8:00 in your own time zone, which also appears in your notifications list. It is on by default for everyone and can be turned off under Settings &rarr; Notifications &rarr; &ldquo;Public holidays&rdquo;. The holiday calendar is built into our servers, so your country is not sent to anyone to work out the holidays. We record which holiday reminders were sent to you (which holiday and year) so each is sent only once.</li>
        <li>To run gifts and challenges. A gift&apos;s sender and note are shown only to its recipient (and, for a gift sent from a 1:1 chat, as a card in that chat, which only the two of you see). Once opened, a gift is shown on the recipient&apos;s profile without its sender; visitors never see who sent a gift or a numbered gift&apos;s number, and nothing about your gifts is shown to anyone you&apos;ve blocked or who has blocked you. Your date of birth is used to check that a sender is 18 or older and that someone under 18 receives gifts only from their connections and never in a live stream. In a live stream, a gift&apos;s effect is shown to the people watching without naming its sender or recipient. When someone opens the gift picker, we work out at that moment, from information we already hold, whether an occasion applies to the person they&apos;re sending to (their birthday, only if they share it with that sender; the anniversary of joining YuKon3t; a connection anniversary, only if both people turned it on; the anniversary of joining a Circle both are in; a public holiday of the country on their profile, only with holiday reminders and Culture occasion suggestions on; one of their Circle events the sender can see; a challenge they won in the last 72 hours; or an occasion they shared themselves), and use it only to order the picker. Occasions are not stored, never show a date or an age, and never send anyone a notification; we never infer anyone&apos;s religion. A challenge&apos;s title, participants and winners are shown to the members of that Circle, or to the people who can see that live stream; the winner moment in a live stream shows the title and how many people won, not their names.</li>
        <li>To block child sexual abuse material, the only automatic check we run on content: photos, and one still frame of each video, uploaded to posts, Stories, Muse, comments, chats (including view-once photos and videos), profile and cover pictures, ambient moments and ads are sent to OpenAI (see Section 4) and checked for sexual content involving minors only; a flagged upload is refused and deleted at once. Nothing else is checked before it appears: text, audio, names and profiles are not screened, and no other category is checked. Content is reviewed by our moderators when someone reports it. No moderator or administrator can open your conversations: a chat message is seen by our moderators only when someone in that conversation reports it, and then only that message.</li>
        <li>To translate posts, comments, chat messages and event organizer updates into a reader&apos;s language: when someone taps &ldquo;Translate&rdquo; under text written in another language, or has turned on &ldquo;Auto-translate&rdquo; in Settings &rarr; Language (off by default), the text of that post, comment, message or update is sent to our AI provider (OpenAI, see Section 4) and the translation is shown to them alongside the original, which is never changed. Only the text is sent, not who wrote or asked for it, and links, @mentions and #hashtags are left out of what is sent. Messages in secret (end-to-end encrypted) chats are never translated: we can&apos;t read them. We save each translation so that anyone else who can already see the same text, and reads it in the same language, gets it without it being sent again; we don&apos;t record who asked for a translation. A saved translation is deleted when the text is edited or deleted, including when the account that wrote it is deleted.</li>
        <li>Live translated captions in 1:1 calls: only when both people in a one-to-one voice or video call turn them on for that call (they are off by default, and either person can turn them off at any time, for both), each person&apos;s own call audio is sent from their device to our AI provider (OpenAI, see Section 4) to be transcribed while their microphone is on, the resulting text is sent to the other person&apos;s device through our calling provider (Daily.co), and it is translated by OpenAI into the other person&apos;s app language. YuKon3t does not store the audio, the transcripts or the translations, and does not log them; OpenAI processes the audio to produce the text and may keep what it receives for a limited time under its own terms (for example, for abuse monitoring); we keep only that captions were agreed to for that call, when transcription ran, and how many caption minutes each person has used this month (to enforce a monthly limit). Captions are never available in calls with more than two people. Calls are not end-to-end encrypted and are not linked to secret chats, so turning on captions in a call does not affect any secret chat.</li>
        <li>To investigate reports, enforce our Community Guidelines, and maintain an audit trail of moderation decisions.</li>
        <li>To compute your trust score from account age, verification status, and report history.</li>
        <li>To review, run, and bill paid ad placements, and to display non-targeted ads to users of the service (see Section 5).</li>
        <li>To detect and prevent fraud, spam, and abuse, including rate-limiting requests.</li>
        <li>To log key product-usage events for reliability and to understand feature usage, in aggregate.</li>
        <li>To communicate with you about your account, security, or policy changes.</li>
      </ul>

      <h2 className="mt-8 font-semibold">3. Legal basis for processing (EEA/UK users)</h2>
      <p className="mt-2 text-foreground-soft">
        Where the General Data Protection Regulation (GDPR) applies, we
        process your data under these legal bases: performance of a contract
        (providing the service you sign up for), legitimate interests
        (safety, fraud prevention, moderation), and consent (optional
        features like uploading media, enabling push notifications, or
        joining a call, which you actively choose to use). You can withdraw
        consent at any time by not using that feature, or by deleting your
        account.
      </p>

      <h2 className="mt-8 font-semibold">4. Third-party service providers</h2>
      <p className="mt-2 text-foreground-soft">
        We use a small number of specialized providers to operate YuKon3t.
        Each processes only the data necessary for its function, under its
        own privacy and security terms:
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-foreground-soft">
        <li><b>Netlify</b> — application hosting and infrastructure.</li>
        <li><b>Neon</b> — our PostgreSQL database provider, storing account and content data.</li>
        <li><b>Resend</b> — sends sign-in and account-related emails.</li>
        <li><b>Cloudflare (R2)</b> — stores uploaded photos and videos, including Story and ad media.</li>
        <li><b>Cloudflare (Stream)</b> — QuickTime (.mov) videos are sent here to be converted to a widely playable MP4, and a live stream recording posted with Record &amp; Post is sent here to make its still frame; the video is still served from R2 above, and the Stream copy is deleted once it is no longer needed. The first time a video is shared from YuKon3t through a device&apos;s share sheet, or a Muse is downloaded, a temporary copy is also sent here once to make a copy with the yukon3t mark baked in; that marked copy is stored in R2, reused for later shares and downloads of the same video, and deleted when the original video is deleted. We don&apos;t record who downloaded or shared a video this way, and its creator isn&apos;t notified. To decide whether a full-screen video may offer Save, the app asks our servers whether it is a copy of a Muse&apos;s video; that check isn&apos;t stored either.</li>
        <li><b>Cloudflare (Turnstile)</b> — a bot check on sign-up, sign-in, password reset, device verification, phone-verification code requests, and ad booking forms, used to tell real people from automated scripts. When it runs, Cloudflare receives technical signals from your browser and network connection (such as your IP address) and processes them under Cloudflare&apos;s own privacy policy; it runs only when you tap “Verify you&apos;re human”, and Cloudflare may then ask you to complete a short check (such as tapping a checkbox). So we can find and fix checks that fail, hang or are left unfinished, we record a short technical note in our product analytics when a check finishes, fails or is left unfinished (a form sent before the check had started or finished, a check that expired unused, or leaving the page while it was running), and, for errors caused by our own setup, in our error-reporting tool. Depending on what happened, the note says: whether the check worked, or why it was left unfinished, and Cloudflare&apos;s error code; roughly how long it took and how long the page was on screen during it (both in broad ranges); whether you were using the iPhone app, the Android app or a browser, and whether you were in the app; whether your device was online; whether the app went into the background during the check; whether Cloudflare asked you to tap its checkbox; whether the check had started and whether Cloudflare&apos;s check loaded; how many times it was retried or re-run automatically; what stage it was at if it gave up or was left; and the page, as its path only (such as /sign-in). It never contains the check&apos;s token, anything you typed, the content of a page or file, or your IP address; as with every product analytics event, our analytics software also attaches the address of the page, with one-time codes and tokens removed, and is configured not to use your IP address to determine your location. If you are signed in (for example, when verifying a new device from Settings), the note is linked to your account ID like other analytics events; on the sign-in and sign-up screens you are usually not signed in yet, so it is linked to an account ID only if this device was used signed in before and not signed out. On our servers we log the outcome and Cloudflare&apos;s error code, never the check&apos;s token, and never anything you typed into the form.</li>
        <li><b>Firebase App Check (Google), with Play Integrity on Android and App Attest (Apple) on iPhone</b> — in the YuKon3t mobile app, on sign-up, sign-in and password reset, the app asks Google&apos;s Firebase App Check for a one-time token showing it is the genuine, unmodified app running on a genuine device. Google, and Apple on iPhone, process app and device integrity signals to produce it, under their own privacy policies, and we verify the token with Google. If it is valid, we may skip the “Verify you&apos;re human” tap; it never replaces that check on the website. We use it only for security and abuse prevention. We store no device identifiers from it, only an anonymous record of the result, platform and app version.</li>
        <li><b>Hive</b> — until December 7, 2026 we used Hive to scan uploaded videos automatically. We no longer send videos to Hive. For videos it held for review before then, the result it returned (whether it found a problem or was unsure, and a short reason) is kept with our moderation records.</li>
        <li><b>OpenAI</b> — the automatic check of uploaded photos and video still frames for child sexual abuse material described in Section 2 (for that check only the image is sent), machine translation of posts, comments, chat messages and event organizer updates when a reader asks for it, and transcription and translation of call audio for live captions when both people in a 1:1 call turn them on (see Section 2). OpenAI may keep the content it receives for a limited time under its own terms, for example for abuse monitoring. We do not send full account profiles to this provider — only the specific content being screened or translated.</li>
        <li><b>Daily.co</b> — powers 1:1 voice/video calls and Collab live sessions, and carries live caption text between the two phones in a call while captions are on (not stored by YuKon3t). If a live session&apos;s host enables cloud recording, the recording is stored by Daily until the host or an admin deletes it.</li>
        <li><b>Firebase Cloud Messaging (Google)</b> — delivers push notifications to the Android and iOS apps. Web push notifications are sent directly to your browser&apos;s push service without a third-party intermediary of ours.</li>
        <li><b>Stripe</b> — processes payments from advertisers booking paid ad placements{coinStoreOpen && <HideInNativeApp>{" and from members buying Y3T Coins on our website"}</HideInNativeApp>} via a hosted Stripe Checkout page{coinStoreOpen && <HideInNativeApp>{", and calculates sales tax or VAT where it applies"}</HideInNativeApp>}. We never receive or store full card numbers.</li>
        <li><b>PostHog (PostHog Inc.)</b> — if enabled, provides product analytics and session replay, processing data on our behalf. It records how the app is used: the pages and screens you visit, your taps and clicks, and recordings of what is shown on your screen during a session. A person profile is created only for signed-in users, and it is identified by your account ID (not your name or email). Message text in chats is excluded from recordings, and the contents of text inputs are masked. As described in Section 1, these analytics requests are flagged so PostHog does not derive your location from your IP address.</li>
        <li><b>GIPHY</b> — powers the GIF search in the post composer, chats, comments and Muse comments. What you type into a GIF search is sent to GIPHY by our servers, without your name or account details. The GIFs you see, including GIFs other people post, load directly from GIPHY&apos;s servers, which receive your IP address and basic browser information as with any web content.</li>
        <li><b>Sentry</b> — if enabled, receives details about application errors (which may include limited technical context about the request that failed) to help us diagnose bugs.</li>
      </ul>
      <p className="mt-2 text-foreground-soft">
        We do not sell your personal information to anyone, including these
        providers, and we do not permit them to use your data for their own
        marketing purposes.
      </p>
      <p className="mt-2 text-foreground-soft">
        Separately, a post can embed a video hosted on YouTube, Vimeo,
        TikTok, Instagram, Facebook, or Dailymotion instead of an uploaded
        file. Viewing that embedded player loads it directly from that
        platform, which may set its own cookies or collect data under its
        own privacy policy — YuKon3t only stores which video is linked, not
        anything the platform itself collects when you view it.
      </p>
      <p className="mt-2 text-foreground-soft">
        Likewise, when a chat message contains something the app recognises
        as a street address (English-style, PO box, and the common
        street-name-first layouts used in German, Dutch, Spanish, Italian and
        Portuguese, or French number-first addresses), the app shows it as a
        link. YuKon3t sends the address nowhere until you tap it; if you do,
        it opens in Google Maps (the Maps app or your browser), and Google
        then receives that address under Google&apos;s own privacy policy.
      </p>

      <h2 className="mt-8 font-semibold">5. Advertising</h2>
      <p className="mt-2 text-foreground-soft">
        YuKon3t sells a small number of paid ad placements to fund the
        service. These are sold at a single flat rate with no audience
        targeting available to advertisers — we do not use your account
        data, activity, or trust score to choose which ad you see, and we do
        not share your personal information with advertisers. We record
        only aggregate, non-personal impression and click counts per ad
        campaign to measure reach and bill fairly; we do not track which
        individual user viewed or clicked a given ad, and we do not use
        third-party advertising or tracking cookies to do so.
      </p>
      <p className="mt-2 text-foreground-soft">
        Every ad is reviewed by a human before it goes live, and ad photos
        and video frames get the same automatic check for child sexual abuse
        material described in Section 2. If you submit an ad booking, see the &quot;Advertiser
        information&quot; item in Section 1 for what we collect from you.
        Clicking through to an advertiser&apos;s link takes you to a
        third-party site we don&apos;t control — see our{" "}
        <a href="/legal/disclaimer" className="text-accent">Disclaimer</a>.
      </p>

      <h2 className="mt-8 font-semibold">6. International data transfers</h2>
      <p className="mt-2 text-foreground-soft">
        YuKon3t is a global service, and our infrastructure providers operate
        data centers in multiple countries, including the United States.
        If you access YuKon3t from the EEA, UK, or elsewhere outside the
        provider&apos;s home region, your data may be transferred to and
        processed in a country with different data protection laws than
        your own. Our providers maintain appropriate safeguards (such as
        Standard Contractual Clauses) for these transfers where required.
      </p>

      <h2 className="mt-8 font-semibold">7. Data retention</h2>
      <p className="mt-2 text-foreground-soft">
        A guest preview session (see Section 1) lasts at most 2 hours; the
        record that a guest visit started (with its link tag, without an IP
        address) is kept with our other usage counts.
      </p>
      <p className="mt-2 text-foreground-soft">
        A Story is deleted 24 hours after you post it. While it is up, anyone
        who can see it may post a copy of it (its photo or video and caption,
        credited to you) to their own feed, to Muse or to a Circle, unless you
        turn off &ldquo;Allow others to repost my Stories&rdquo; in Settings
        (it is on by default); you are notified of a copy you are able to see. That copy is
        their post or Muse: it is kept like any other post until they delete
        it or their account, and it is not deleted when your Story expires,
        when you delete your Story or your account, or when you turn reposting
        off. The same applies to a copy you post of your own Story.
      </p>
      <p className="mt-2 text-foreground-soft">
        We retain your account and content data for as long as your account
        is active. If you delete your account, your profile, posts,
        messages, Stories, and Circle/Channel memberships are permanently
        deleted, subject to a short operational delay for backup rotation.
        Moderation records (reports and audit log entries) tied to
        enforcement actions may be retained separately for a limited period
        to maintain platform safety and legal compliance, even after an
        associated account is deleted. An upload flagged by the automatic
        check for child sexual abuse material is deleted straight away and
        not kept; a record that the upload was rejected, when, and the
        category involved is kept with our moderation records. Content held
        for review by the automatic checks we ran before December 7, 2026 is
        kept, hidden from everyone except its author and our moderators,
        until a moderator publishes or removes it; it is not deleted
        automatically while it waits. Ad campaign records, including
        advertiser contact details and creative, are retained after a
        campaign ends for our accounting and audit purposes. Recordings of
        Collab live sessions are retained by Daily.co until the host or an
        admin deletes them. Saved translations of a post, comment, message or
        event organizer update are deleted along with it, and when it is
        edited. Event organizer updates and attendance records are deleted
        with the event (see Section 1). YuKon3t does not store live call captions
        (audio or text), though OpenAI may keep the audio and text it
        processes for a limited time under its own terms; the record that captions were used in a call is deleted with the
        call record, and caption-minute counts with your account.
      </p>
      {isViewOnceConfigured() && (
        <p className="mt-2 text-foreground-soft">
          <b>View-once photos and videos.</b> A photo or video sent as
          &quot;view once&quot; in a one-to-one chat is stored in private
          storage with no public link. When it is sent, the photo (or, for a
          video, one still frame) is checked automatically like any other
          chat photo or video (for sexual content involving minors and
          explicit sexual content). When the recipient opens it, the file is deleted from our
          storage: normally immediately, and within a few minutes at most if
          their app could not confirm it. If it is never opened, the file is
          deleted 14 days after it was sent, or sooner if the sender deletes
          the message for everyone; if the chat or the sender&apos;s account
          is deleted first, the file can no longer be opened by anyone and is
          removed from storage within 15 days. We do not keep a copy for
          moderation or any other purpose, and the file itself is never
          included in our database backups. We do keep the message record:
          that a view-once photo or video was sent, by whom, when, and whether
          and when it was opened. We cannot prevent the recipient from
          capturing what is on their screen.
        </p>
      )}
      {privateChatMedia && (
        <p className="mt-2 text-foreground-soft">
          <b>Photos, videos and voice notes in chats.</b> New photos, videos
          (with the still frame we use to check a video) and voice notes sent
          in chats, including ones shared in from other apps, are kept in
          private storage with no public link. They are shown only to people
          signed in to YuKon3t who are members of that chat at the time: once
          someone leaves or is removed from a chat, or when they and the
          sender have blocked each other, or while a hidden chat is locked,
          they can no longer open them. Each time, after we check this, the
          app gets a short-lived link to that one file: about 30 minutes for a
          photo, about 2 hours for a video or voice note, and up to 15 minutes
          in a secret chat; a link already given out keeps working until it
          runs out. Our moderators can open one only when its message has been
          reported or held for review, and each such access is recorded.
          Photos and video frames get the automatic check for child sexual
          abuse material as before (our moderation provider, OpenAI, fetches
          them through a link that works for 5 minutes), and a video in a format many devices can&apos;t play
          (such as an iPhone .mov) may be converted through our video provider
          (Cloudflare Stream), which keeps its temporary copy only while the
          conversion runs. These files are deleted when their message is
          deleted for everyone, when the chat is deleted, when a report leads
          to its removal, or with the sender&apos;s account, unless a forwarded
          copy still uses the same file. Photos, videos and voice notes sent
          before this change are still stored as before, where anyone who has
          a file&apos;s link can open it; we will move them to private storage
          in a later step. A Muse shared into a chat still uses the
          Muse&apos;s own file. Photos, videos and voice notes in secret chats
          are private in the same way but are not end-to-end encrypted. We
          cannot prevent anyone who can see them from capturing their screen.
        </p>
      )}
      <p className="mt-2 text-foreground-soft">
        <b>Profile pictures.</b> Profile pictures are kept in private
        storage with no public link, and are shown only to people signed in
        to YuKon3t (not to anyone you have blocked or who has blocked you).
        A picture you add is stored as a small version, which signed-in
        members see, and a larger version, which only you and your
        connections can open. Both get the automatic check for child sexual
        abuse material, like any other uploaded photo. When you change your picture, the previous one is
        deleted from our storage. We cannot prevent someone who can see your
        picture from capturing what is on their screen.
      </p>
      <p className="mt-2 text-foreground-soft">
        <b>Hidden chats.</b> If you hide a chat, we store which chats you
        have hidden and when, and a one-way hash of the PIN you chose (never
        the PIN itself), together with a count of recent wrong PIN attempts.
        This is visible only to your own account; the other people in the
        chat are not told. Hiding changes where a chat is shown to you and
        what its notifications say. It does not change how the messages are
        stored, scanned or retained.
      </p>
      <p className="mt-2 text-foreground-soft">
        <b>Forwarded messages.</b> When you forward a chat message, we store
        a copy of it as a new message from you in each chat you picked, with
        a mark that it was forwarded. We don&apos;t record who wrote the
        original or which chat it came from. A forwarded photo, video or
        voice note points at the same stored file as the original, so that
        file is kept until no message (or post, story or Muse) uses it any
        more. Your copy follows the same rules as any message you send: it is
        included in your data export and deleted with your account or when
        you delete it for everyone; deleting the original doesn&apos;t
        delete the copies. Like all chat text, forwarded text is not scanned
        automatically. Messages from secret (end-to-end encrypted) chats and
        view-once photos and videos can&apos;t be forwarded.
      </p>
      <p className="mt-2 text-foreground-soft">
        <b>Saving chat photos and videos.</b> You can save a photo or video
        from a chat you are in to your device. To do that, the app asks our
        servers for a short-lived download link (valid for 5 minutes) for
        that one message, after checking you can still see it; the file then
        comes straight from our storage provider (Cloudflare R2) to your
        device. We don&apos;t record which photos or videos you save, and the
        sender isn&apos;t told; the only thing counted is how many links your
        account asked for in the last 10 minutes, in a short-lived rate-limit
        counter. View-once photos and videos, and photos and videos in secret
        chats, can&apos;t be saved this way. Once saved, the copy on your
        device is outside YuKon3t: deleting the message, or your account,
        doesn&apos;t remove it. In the same way, anyone you send a photo or
        video to can keep a copy.
      </p>

      <p className="mt-2 text-foreground-soft">
        <b>Games.</b> Your progress on the Games page (which puzzles and games
        you have cleared) is kept while your account exists, is included in
        your data export, and is deleted with your account. A puzzle or game
        you haven&apos;t finished is kept on your device only (Four in a Row
        and Tic-Tac-Toe against the computer, Blackjack and Ghost Racing aren&apos;t kept
        at all; your own highest Bowling total at each level is also kept
        on that device only, until you sign out there), never on our servers, until you finish it, move on to another one at that level,
        or sign out on that device. A Four in a Row, Tic-Tac-Toe, Chess, Pool, Snooker, Word Tiles or Bowling game with someone is kept
        on our servers while both accounts exist, so both players can see it;
        it is deleted when either player&apos;s account is deleted, or with
        the Circle or Collab it was played in. A Word Tiles group game (3 or 4 players) is
        kept while the game exists: a player&apos;s own place in it is deleted
        with their account (the game goes on without them), and the whole game
        is deleted with its Circle or Collab, or with the host&apos;s account
        (a group game still being played is first handed to another player, so
        it is not deleted then; a group game that hasn&apos;t started yet, or has
        ended, is). A Ghost Racing run you share
        is kept until you delete it or share another on that track there, and
        is deleted with your account or (for a run shared to a Circle or Collab)
        with the Circle or Collab. An invite nobody answers runs
        out after a day, and a game nobody moves in for a week ends without a
        result (the record of it is kept until one of those deletions).
      </p>

      <p className="mt-2 text-foreground-soft">
        <b>Birthday reminders and wishes.</b> While you share your birthday (the default), we
        keep a record of each reminder sent about it (who was reminded, for
        which year and day) and of each birthday wish (who sent it to whom,
        for which year, and which message it was). A wish itself is an
        ordinary direct message and follows the same rules as any message.
        These records are deleted with either person&apos;s account. Your
        device&apos;s time zone is kept on your account until it changes or
        your account is deleted.
      </p>

      <p className="mt-2 text-foreground-soft">
        <b>Public-holiday reminders.</b> We keep a record of each holiday
        reminder sent to you (which holiday, which year and on which date), so
        it is never sent twice. These records are deleted with your account.
      </p>

      <p className="mt-2 text-foreground-soft">
        <b>Gifts and challenges.</b> Gift records are kept while both
        accounts exist. Hiding a gift only takes it off your profile; a gift
        a moderator removes is marked removed (with when), and the items it
        gave are taken back, rather than deleted. If the sender deletes their
        account, a gift they sent stays with its recipient without the
        sender (shown as from a deleted account), and the internal record of
        it is kept without them. If the recipient deletes their account, the
        gifts they received, the items they own, what they wear and their
        showcase pins are deleted. A chat card for a gift stays in the chat
        as part of its history. Occasions you share about yourself stay
        listed for 7 days; one you remove is marked removed but still counts
        toward the one-per-30-days limit; those shared more than 30 days ago
        are deleted automatically by a daily clean-up, and all of them, with
        your gift settings, are deleted with your account. A challenge
        is kept after its host deletes their account, without the host; a
        participant&apos;s or winner&apos;s place in a challenge is deleted
        with their account; a challenge is deleted with the Circle or live
        stream it belongs to. When a challenge is cancelled or a moderator
        reverses it, its Arena Champion badges are taken back (marked
        removed, not deleted) and its winners&apos; notifications are
        removed. Audit log entries for challenges are kept with our other
        moderation records. Your Y3T Coin balance, its history and your
        favorite gifts are kept while your account exists and deleted with it
        (the history is never edited, only added to); an admin&apos;s coin grant
        is also recorded in our audit log.
      </p>

      <p className="mt-2 text-foreground-soft">
        <b>Muse comments.</b> A comment or reply on a Muse is kept until its
        author, the Muse&apos;s creator or an admin deletes it. Deleting a
        comment also deletes its replies and every like on them. All of a
        Muse&apos;s comments, replies and likes are deleted when the Muse is
        deleted. When you delete your account, your Muse comments and
        replies (together with the replies other people wrote under your
        comments) and your likes on comments and replies are deleted. Muse
        comments are not included in &ldquo;Export my data&rdquo;.
      </p>

      <h2 className="mt-8 font-semibold">8. Your rights</h2>
      <p className="mt-2 text-foreground-soft">
        Regardless of where you live, you can access, export, correct, or
        permanently delete your data at any time from{" "}
        <a href="/settings" className="text-accent">Settings</a> — for free,
        with no limit, and without needing to contact us. Depending on your
        location, you may also have the right to:
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-foreground-soft">
        <li><b>EEA/UK (GDPR)</b>: access, rectification, erasure, restriction of processing, data portability, and objection to processing based on legitimate interest.</li>
        <li><b>California (CCPA/CPRA)</b>: the right to know what personal information we collect, the right to delete it, and the right to opt out of its sale — we do not sell personal information, so there is nothing to opt out of. We do not discriminate against users who exercise these rights.</li>
        <li><b>Other jurisdictions</b>: many countries have similar data protection frameworks; we honor equivalent requests on a good-faith basis regardless of where you&apos;re located.</li>
      </ul>
      <p className="mt-2 text-foreground-soft">
        To exercise a right that isn&apos;t self-service in Settings, contact
        us using the details in Section 12.
      </p>

      <h2 className="mt-8 font-semibold">9. Children&apos;s privacy</h2>
      <p className="mt-2 text-foreground-soft">
        YuKon3t is not directed to, and is not intended for use by, anyone
        under 16 years old. We do not knowingly collect personal information
        from anyone under 16. If we learn that we have collected information
        from someone under 16, we will delete it and close the associated
        account promptly.
      </p>

      <h2 className="mt-8 font-semibold">10. Cookies</h2>
      <p className="mt-2 text-foreground-soft">
        We use a session cookie to keep you signed in (for a guest preview,
        a temporary session cookie that expires after at most 2 hours). It
        lasts 30 days and is renewed while you keep using YuKon3t, so you stay
        signed in until you sign out, change or reset your password, or go 30
        days without opening the app or site. For your security, renewal stops
        120 days after you signed in, so you will be asked to sign in again at
        least every 120 days, even if you use YuKon3t every day. We also use a
        small, non-sensitive cookie to remember your light/dark/system theme
        preference, and another to remember whether you turned on the
        &ldquo;Latest&rdquo; (newest first) switch on Home and Muse. When you open a YuKon3t page while signed out
        (for example a link someone shared with you), we keep the address of that page in a short-lived cookie so we
        can take you back to it after you sign in or create your account; it holds nothing else, is deleted as soon
        as it has been used, and expires on its own after 2 hours. We do not use third-party advertising or tracking
        cookies on YuKon3t. If you complete a paid ad booking, Stripe&apos;s
        hosted checkout page (on stripe.com, outside YuKon3t) may set its own
        cookies under Stripe&apos;s own privacy policy.
      </p>
      <p className="mt-2 text-foreground-soft">
        The app also keeps some device-only preferences in your
        browser&apos;s local storage, such as your Data saver setting, which
        is saved on that device only. If you choose a photo of your own as the
        background of your video in a Collab session (on a computer), the app
        reads it on your device, makes a smaller copy that fits the video
        (without the photo&apos;s hidden details, such as where it was taken)
        and keeps only that copy in your browser&apos;s storage on that device,
        tied to your account, one photo at a time, together with which
        background you chose. The photo is never uploaded to us or anyone
        else; others in the call see it only as the background of your own
        video. It is deleted from that device when you remove or replace it,
        or sign out. To load faster on slow connections, the
        app saves a copy of YuKon3t&apos;s own app files (code, fonts and
        icons) and a &ldquo;You&apos;re offline&rdquo; page on your device;
        that copy never includes your messages, posts, photos, profile
        pictures or other personal content. When you play a post&apos;s music,
        the app makes that track&apos;s sound on your device (the tracks are
        YuKon3t&apos;s own, written and played by the app&apos;s code) and keeps it
        there so it doesn&apos;t have to make it again; it contains nothing about
        you, and nothing is sent to us or anyone else to play it. To decide whether to use less
        data, the app reads the connection information your browser provides
        (such as whether your device&apos;s data saver is on) and how long
        its own recent requests took; this is worked out on your device and
        is not sent to us. When we have updated YuKon3t and you tap
        &ldquo;New version available&rdquo; (or the app reloads by itself
        because of a call you accepted or declined), text you were typing in
        a new post or in the comment box on a post&apos;s own page is kept in
        that browser tab&apos;s session storage on your device so it can be
        put back after the reload (an unsent chat message is already kept on
        your device as a draft until it is sent). That copy is tied to your
        account, is never sent to us, and is deleted once it has been put
        back, when its 10 minutes are up (or, if the app wasn&apos;t running
        at that moment, as soon as it runs again), when you sign out, or when
        the tab is closed. Passwords, codes and payment details are never
        kept this way. If you had just accepted or declined a call, the app
        notes that call and your answer there too; the note is only used
        within 30 seconds and is deleted as soon as the app has reloaded.
        On the Games page, a game you haven&apos;t finished is kept in your
        browser&apos;s local storage on that device, tied to your account, one
        per level and game, so you can carry on later: for Sudoku the puzzle
        and the digits and notes you have entered; for Memory Pairs which
        cards you have turned over, for Merge the moves you have made and
        for Chess against the computer the moves of the game so far (yours
        and the computer&apos;s), for Pool and Snooker against the computer
        every shot so far (yours and the computer&apos;s), for Word Tiles against the computer every turn so far (yours and the computer&apos;s), for Penalty Shootout against the computer your choice on every kick so far and the club you picked, for Jigsaw the pieces you have tried and where, in order, for Bowling against the computer every throw so far (yours and the computer&apos;s) plus your own highest total at each level, each with that game&apos;s sealed code (see
        Section 1) and when your device received it; a saved game too old to
        be checked is removed
        (Four in a Row and Tic-Tac-Toe against the computer, Blackjack, Ghost Racing and Bowling played by two to four people on one device save nothing on the device, and
        games with someone, Word Tiles group games included, are kept on our servers and never on the device, see Section 7). It is
        never sent to us while you play (only a finished game is sent, to be
        checked), and it is removed from that device when you finish it,
        move on to another one at that level, or sign out.
      </p>

      <h2 className="mt-8 font-semibold">11. Data security</h2>
      <p className="mt-2 text-foreground-soft">
        We use industry-standard technical safeguards, including encrypted
        connections (HTTPS/TLS) everywhere, encrypted secrets management,
        rate limiting, and per-request access controls that verify every
        action server-side. Voice/video calls and live sessions are relayed
        through our video provider using encrypted connections. If you set a
        password, we never store it in plain text — only a salted bcrypt
        hash, which we cannot reverse to see your actual password. No method
        of transmission or storage is 100% secure, and we cannot guarantee
        absolute security. If we become aware of a data breach affecting
        your personal information, we will notify affected users and
        relevant authorities as required by applicable law.
      </p>

      <h2 className="mt-8 font-semibold">12. Contact us</h2>
      <p className="mt-2 text-foreground-soft">
        Questions about this policy, or requests to exercise your data
        rights, can be sent to the email address associated with your
        account&apos;s support channel, or by replying to any account
        notification email. We aim to respond within 30 days.
      </p>

      <h2 className="mt-8 font-semibold">13. Changes to this policy</h2>
      <p className="mt-2 text-foreground-soft">
        We may update this Privacy Policy as YuKon3t evolves. Material
        changes will be announced in-app or by email before they take
        effect. Continued use of YuKon3t after a change takes effect
        constitutes acceptance of the updated policy.
      </p>
    </div>
  );
}
