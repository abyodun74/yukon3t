"use server";

import { redirect, RedirectType } from "next/navigation";
import { getPasswordHash, isPasswordResetRequired, requireUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { activeWidgetTokensOf } from "@/lib/ambient-access";
import {
  onboardingSchema,
  profileUpdateSchema,
  privacySchema,
  ringtoneSchema,
  notificationAlertsSchema,
  autoTranslateSchema,
  setPasswordSchema,
  usernameSchema,
} from "@/lib/validations";
import { hashPassword, verifyPassword } from "@/lib/passwords";
import { recomputeTrustScore } from "@/lib/trust";
import { checkRateLimit } from "@/lib/rate-limit";
import { updateUserEmbedding } from "@/lib/embeddings";
import { revalidatePath } from "next/cache";
import { signOut } from "@/lib/auth";
import { revokeBackgroundTokens } from "@/lib/background-bearer";
import { getDeviceId, getDeviceLabel } from "@/lib/device-id";
import { evaluateDevice, trustDevice, touchKnownDevice } from "@/lib/device-trust";
import { createDeviceChallenge, verifyDeviceChallenge } from "@/lib/device-challenge";
import { DEFAULT_LOCALE } from "@/lib/i18n/locales";
import { getClientIp } from "@/lib/client-ip";
import { passesBotGate } from "@/lib/bot-gate";
import { captchaErrorCode } from "@/lib/turnstile-shared";
import { getHiddenState, isHiddenUnlocked } from "@/lib/hidden-chats";
import type { HiddenState } from "@/lib/hidden-chats-rules";
import { absoluteAvatarUrl } from "@/lib/avatar-storage";
import { exportSentMessage } from "@/lib/chat-media-export";
import { loadGiftExport } from "@/lib/gift-export";
import { loadLiveInviteExport } from "@/lib/live-invite-export";
import { loadStoryLikeExport } from "@/lib/story-like-export";
import { loadGameMatchExport, loadGroupMatchExport } from "@/lib/games/match-export";
import { handOverGroupGamesBeforeAccountDeletion } from "@/lib/games/group-matches-data";
import { loadGhostExport } from "@/lib/games/ghosts-data";
import { collectAccountMedia, deleteAccountMedia } from "@/lib/account-media";
import { groupsOnlyMemberOf, deleteGroupsLeftEmpty } from "@/lib/chat-media-cleanup";
import { likeGroupsTouchedByUser, recomputeLikeGroups } from "@/lib/like-groups";
import { birthdayNoticePendingAtSignUp } from "@/lib/birthdays";
import { isProfileComplete } from "@/lib/profile-complete";
import { onboardingErrorPath, postOnboardingDestination } from "@/lib/post-onboarding-landing";
import { verifyAccountReauth } from "@/lib/account-reauth";
import { APP_REVIEW_DEMO_REFUSED } from "@/lib/app-review-demo";

/**
 * First-time onboarding (/onboarding). Only for a profile that isn't complete yet (isProfileComplete, the same rule the
 * page uses to send a finished profile on); a finished one is sent to Discover and nothing is written. The birth date
 * is recorded here only for an account that has none (magic-link, Google and Apple accounts are created without one;
 * password / phone sign-up already recorded it): an account that has one keeps it, whatever the form sends, and the
 * page doesn't ask for it again. That write is guarded on `birthDate: null` in the database, so a race with Settings'
 * "Add your birth date" (setBirthDateOnce) can't replace one either.
 */
export async function completeOnboarding(formData: FormData) {
  const user = await requireUser();
  if (isProfileComplete(user)) {
    redirect("/discover");
  }
  const needsBirthDate = user.birthDate === null;

  const fields = {
    name: formData.get("name"),
    bio: formData.get("bio") ?? "",
    country: formData.get("country"),
    languages: formData.getAll("languages"),
    interests: formData.getAll("interests"),
    openToIntents: formData.getAll("openToIntents"),
  };
  const parsed = onboardingSchema.omit({ birthDate: true }).safeParse(fields);
  // Only asked of an account without one; an account that has a birth date keeps it, whatever the form sends.
  const parsedBirthDate = needsBirthDate ? onboardingSchema.shape.birthDate.safeParse(formData.get("birthDate")) : null;

  if (!parsed.success || (parsedBirthDate && !parsedBirthDate.success)) {
    const underage = Boolean(parsedBirthDate && !parsedBirthDate.success);
    redirect(onboardingErrorPath(underage ? "underage" : "invalid", formData.get("next")));
  }

  const { name, bio, country, languages, interests, openToIntents } = parsed.data;
  const birthDate = parsedBirthDate?.success ? parsedBirthDate.data : null;

  const profile = prisma.user.update({
    where: { id: user.id },
    data: {
      name,
      bio,
      country,
      languages,
      interests,
      interestsLower: interests.map((i) => i.toLowerCase()),
      openToIntents,
      // When joining finished, kept from the first time: the announce-new-members cron (src/lib/new-member-alerts.ts)
      // announces an account a little after this, once.
      onboardedAt: user.onboardedAt ?? new Date(),
    },
    select: { id: true },
  });
  if (birthDate) {
    await prisma.$transaction([
      profile,
      // Magic-link, Google and Apple accounts are created without a birth date, so this is their sign-up's age check:
      // an under-18 account is owed the one-time "your birthday is now shared" notice once it turns 18. Only when the
      // birth date is first recorded (never over one already there), and the flag is never cleared here.
      prisma.user.updateMany({
        where: { id: user.id, birthDate: null },
        data: {
          birthDate,
          ...(birthdayNoticePendingAtSignUp(birthDate, user.birthdayAudience, new Date())
            ? { birthdaySharingNoticePending: true }
            : {}),
        },
      }),
    ]);
  } else {
    await profile;
  }
  await updateUserEmbedding(user.id, { name, username: user.username, bio, interests });

  await recomputeTrustScore(user.id);
  revalidatePath("/home");
  // Where the account lands (postOnboardingDestination, src/lib/post-onboarding-landing.ts): a safe `next` the user
  // carried into onboarding first; else a NEW verified account (created on or after NEW_ACCOUNT_MUSE_LANDING_FROM,
  // never onboarded before) lands on Muse; else Home with ?onboarded=1, where the "Turn on notifications?" sheet
  // opens (PushPermissionPrompt, src/components/push-permission-prompt.tsx, which also strips the marker). Decided
  // from the row read before this write, so `onboardedAt` is still the pre-onboarding value.
  redirect(postOnboardingDestination(user, formData.get("next")));
}

export async function updateProfile(formData: FormData) {
  const user = await requireUser();
  const parsed = profileUpdateSchema.safeParse({
    name: formData.get("name"),
    bio: formData.get("bio") ?? "",
    country: formData.get("country"),
    languages: formData.getAll("languages"),
    interests: formData.getAll("interests"),
    openToIntents: formData.getAll("openToIntents"),
  });

  if (!parsed.success) {
    redirect(`/u/${user.id}?error=invalid`, RedirectType.replace);
  }

  const { name, bio, country, languages, interests, openToIntents } = parsed.data;

  await prisma.user.update({
    where: { id: user.id },
    data: {
      name,
      bio,
      country,
      languages,
      interests,
      interestsLower: interests.map((i) => i.toLowerCase()),
      openToIntents,
    },
  });
  await updateUserEmbedding(user.id, { name, username: user.username, bio, interests });

  await recomputeTrustScore(user.id);
  revalidatePath(`/u/${user.id}`);
  redirect(`/u/${user.id}?saved=1`, RedirectType.replace);
}

export async function updatePrivacy(formData: FormData) {
  const user = await requireUser();
  const parsed = privacySchema.safeParse({
    postsVisibility: formData.get("postsVisibility"),
    discoverable: formData.get("discoverable") === "on",
    // On by default (User.allowStoryReposts); unticking it refuses every repost of this person's Stories by anyone else.
    allowStoryReposts: formData.get("allowStoryReposts") === "on",
    // On by default (User.allowMuseDownloads); unticking it leaves everyone else a link share only for this person's
    // Muses (no Download, no file attached to a device share). Their own downloads are never affected.
    allowMuseDownloads: formData.get("allowMuseDownloads") === "on",
  });

  if (!parsed.success) {
    redirect("/settings?error=invalid", RedirectType.replace);
  }

  // HIDDEN ("invisible to everyone") is admin-only — the Settings UI only
  // renders that option for admins, but a crafted form POST could still
  // submit it, so re-check here rather than trusting the client.
  if (parsed.data.postsVisibility === "HIDDEN" && !user.isAdmin) {
    redirect("/settings?error=invalid", RedirectType.replace);
  }

  await prisma.user.update({
    where: { id: user.id },
    data: parsed.data,
  });

  revalidatePath("/settings");
  redirect("/settings?saved=1", RedirectType.replace);
}

export async function updateRingtone(formData: FormData) {
  const user = await requireUser();
  const parsed = ringtoneSchema.safeParse({ ringtone: formData.get("ringtone") });

  if (!parsed.success) {
    redirect("/settings?error=invalid", RedirectType.replace);
  }

  await prisma.user.update({
    where: { id: user.id },
    data: parsed.data,
  });

  revalidatePath("/settings");
  redirect("/settings?saved=1", RedirectType.replace);
}

/**
 * Settings -> Notifications: whether this account hears about new members joining (NEW_MEMBER_JOINED) and gets
 * public-holiday reminders (HOLIDAY_TODAY, src/lib/holidays.ts), and gets Games hub notices (GAME_MATCH_INVITE /
 * GAME_MATCH_TURN, src/lib/games/matches-data.ts). All on by default; an unticked box is the opt-out.
 */
export async function updateNotificationAlerts(formData: FormData) {
  const user = await requireUser();
  const parsed = notificationAlertsSchema.safeParse({
    newMemberAlerts: formData.get("newMemberAlerts") === "on",
    holidayReminders: formData.get("holidayReminders") === "on",
    gameNotifications: formData.get("gameNotifications") === "on",
  });

  if (!parsed.success) {
    redirect("/settings?error=invalid", RedirectType.replace);
  }

  await prisma.user.update({
    where: { id: user.id },
    data: parsed.data,
  });

  revalidatePath("/settings");
  redirect("/settings?saved=1", RedirectType.replace);
}

/** Settings -> Language: translate other people's posts, comments and messages automatically (src/lib/translation.ts). */
export async function updateAutoTranslate(formData: FormData) {
  const user = await requireUser();
  const parsed = autoTranslateSchema.safeParse({ autoTranslate: formData.get("autoTranslate") === "on" });

  if (!parsed.success) {
    redirect("/settings?error=invalid", RedirectType.replace);
  }

  await prisma.user.update({
    where: { id: user.id },
    data: parsed.data,
  });

  // The root layout hands the setting to every page (ContentTranslationProvider), so refresh it everywhere.
  revalidatePath("/", "layout");
  redirect("/settings?saved=1", RedirectType.replace);
}

export async function setPassword(formData: FormData) {
  const user = await requireUser();
  // A demo account's password comes from APP_REVIEW_DEMO_PASSWORD only (fixAppReviewDemoAccount).
  if (user.isAppReviewDemo) {
    redirect(`/settings?error=${APP_REVIEW_DEMO_REFUSED}`, RedirectType.replace);
  }
  const parsed = setPasswordSchema.safeParse({
    password: formData.get("password"),
    currentPassword: formData.get("currentPassword") || undefined,
  });
  if (!parsed.success) {
    redirect("/settings?error=invalid", RedirectType.replace);
  }

  // A password change is a credential-issuance event, not a profile edit —
  // without re-proving the existing password, anyone who merely rides a
  // stolen/hijacked session cookie (XSS, malware, a shared device) could
  // silently install a password-login backdoor that outlives the cookie
  // itself. Only enforced once a password already exists; the very first
  // "set a password" from a magic-link-only account has nothing to re-prove.
  const currentPasswordHash = await getPasswordHash(user.id);
  if (currentPasswordHash) {
    const allowed = await checkRateLimit("passwordLogin", user.id);
    if (!allowed) {
      redirect("/settings?error=rate_limited", RedirectType.replace);
    }
    const currentValid =
      parsed.data.currentPassword && (await verifyPassword(parsed.data.currentPassword, currentPasswordHash));
    if (!currentValid) {
      redirect("/settings?error=current_password_invalid", RedirectType.replace);
    }
    // A forced reset exists to retire the old password, so it can't be chosen again.
    if (
      (await isPasswordResetRequired(user.id)) &&
      (await verifyPassword(parsed.data.password, currentPasswordHash))
    ) {
      redirect("/settings?error=same_password", RedirectType.replace);
    }

    // New/unrecognized-device step-up — the current password proves account
    // ownership, but SECURITY.md's own threat model for this exact action is
    // a hijacked/stolen *session* (XSS, malware, a shared device) trying to
    // install a durable password-login backdoor while riding a live cookie;
    // the attacker in that scenario can already have the real current
    // password re-typed for them via a phished/keylogged session. A device
    // they've never used before is the one signal that scenario can't fake,
    // so require the emailed code before actually applying the change.
    const deviceId = await getDeviceId();
    const evaluation = await evaluateDevice(user.id, deviceId);
    if (evaluation.status === "unrecognized" && deviceId) {
      const sendAllowed = await checkRateLimit("deviceChallengeSend", `devchallenge:send:${user.id}`);
      if (!sendAllowed) {
        redirect("/settings?error=rate_limited", RedirectType.replace);
      }
      const newPasswordHash = await hashPassword(parsed.data.password);
      const label = await getDeviceLabel();
      const challenge = await createDeviceChallenge({
        userId: user.id,
        email: user.email,
        purpose: "PASSWORD_CHANGE",
        deviceId,
        deviceLabel: label,
        locale: DEFAULT_LOCALE,
        newPasswordHash,
      });
      redirect(`/settings/verify-device?challengeId=${challenge.id}`);
    }
    if (deviceId) {
      if (evaluation.status === "trusted_first_device") {
        await trustDevice(user.id, deviceId, await getDeviceLabel());
      } else {
        await touchKnownDevice(user.id, deviceId);
      }
    }
  }

  let username = user.username;
  if (!username) {
    const usernameResult = usernameSchema.safeParse(formData.get("username"));
    if (!usernameResult.success) {
      redirect("/settings?error=invalid", RedirectType.replace);
    }
    const taken = await prisma.user.findUnique({ where: { username: usernameResult.data } });
    if (taken) {
      redirect("/settings?error=username_taken", RedirectType.replace);
    }
    username = usernameResult.data;
  }

  const passwordHash = await hashPassword(parsed.data.password);
  await prisma.user.update({
    where: { id: user.id },
    // Invalidates every other outstanding session (JWT strategy has no
    // server-side token to revoke individually — see requireUser's
    // sessionInvalidatedAt check) — the same mechanism the forgot-password
    // reset flow already relies on, closing off a hijacked cookie the
    // instant the real owner changes their password.
    data: { username, passwordHash, passwordResetRequiredAt: null, sessionInvalidatedAt: new Date() },
  });
  // The ambient widget's bearer token isn't a session either: end it with the rest.
  await prisma.ambientWidgetToken.updateMany(activeWidgetTokensOf(user.id));

  revalidatePath("/settings");
  redirect("/settings?saved=1", RedirectType.replace);
}

/** Completes a password change that setPassword above paused on for an unrecognized device. */
export async function confirmPasswordChangeDeviceChallenge(formData: FormData) {
  const user = await requireUser();
  if (user.isAppReviewDemo) {
    redirect(`/settings?error=${APP_REVIEW_DEMO_REFUSED}`, RedirectType.replace);
  }
  const challengeId = String(formData.get("challengeId") ?? "");
  const code = String(formData.get("code") ?? "").trim();

  const botCheck = await passesBotGate(formData, await getClientIp(), "confirmPasswordChangeDeviceChallenge");
  if (!botCheck.ok) {
    redirect(`/settings/verify-device?challengeId=${encodeURIComponent(challengeId)}&error=${captchaErrorCode(botCheck.reason)}`, RedirectType.replace);
  }
  const allowed = await checkRateLimit("deviceChallengeCheck", `devchallenge:${user.id}`);
  if (!allowed) {
    redirect(`/settings/verify-device?challengeId=${challengeId}&error=rate_limited`, RedirectType.replace);
  }

  const result = await verifyDeviceChallenge(challengeId, user.id, code);
  if (!result.ok) {
    redirect(`/settings/verify-device?challengeId=${challengeId}&error=${result.error}`, RedirectType.replace);
  }
  if (result.challenge.purpose !== "PASSWORD_CHANGE" || !result.challenge.newPasswordHash) {
    redirect("/settings?error=invalid", RedirectType.replace);
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash: result.challenge.newPasswordHash,
      passwordResetRequiredAt: null,
      sessionInvalidatedAt: new Date(),
    },
  });
  await prisma.ambientWidgetToken.updateMany(activeWidgetTokensOf(user.id));
  await trustDevice(user.id, result.challenge.deviceId, await getDeviceLabel());

  revalidatePath("/settings");
  redirect("/settings?saved=1", RedirectType.replace);
}

export async function resendPasswordChangeDeviceChallenge(formData: FormData) {
  const user = await requireUser();
  const challengeId = String(formData.get("challengeId") ?? "");

  const botCheck = await passesBotGate(formData, await getClientIp(), "resendPasswordChangeDeviceChallenge");
  if (!botCheck.ok) {
    redirect(`/settings/verify-device?challengeId=${encodeURIComponent(challengeId)}&error=${captchaErrorCode(botCheck.reason)}`, RedirectType.replace);
  }

  const existing = await prisma.securityChallenge.findUnique({ where: { id: challengeId } });
  if (
    !existing ||
    existing.userId !== user.id ||
    existing.purpose !== "PASSWORD_CHANGE" ||
    !existing.newPasswordHash
  ) {
    redirect("/settings?error=invalid", RedirectType.replace);
  }

  const allowed = await checkRateLimit("deviceChallengeSend", `devchallenge:send:${user.id}`);
  if (!allowed) {
    redirect(`/settings/verify-device?challengeId=${challengeId}&error=rate_limited`, RedirectType.replace);
  }

  const label = await getDeviceLabel();
  const challenge = await createDeviceChallenge({
    userId: user.id,
    email: user.email,
    purpose: "PASSWORD_CHANGE",
    deviceId: existing.deviceId,
    deviceLabel: label,
    locale: DEFAULT_LOCALE,
    newPasswordHash: existing.newPasswordHash,
  });
  redirect(`/settings/verify-device?challengeId=${challenge.id}&sent=1`, RedirectType.replace);
}

/**
 * "Export my data". Needs `proof` that it's the account holder (the password, or an emailed code from
 * requestAccountReauthCode: verifyAccountReauth), because the file is everything the account holds and a stolen or
 * borrowed session must not be able to walk away with it.
 */
export async function exportMyData(proof?: unknown) {
  const user = await requireUser();

  const reauth = await verifyAccountReauth(user.id, "export", proof);
  if (!reauth.ok) {
    return { error: reauth.error, data: null };
  }
  // The App Review demo accounts are shared with Apple's reviewers: no data export from them.
  if (user.isAppReviewDemo) {
    return { error: APP_REVIEW_DEMO_REFUSED, data: null };
  }

  // Repeatable to trigger and expensive to serve (a full, unbounded dump of
  // everything the user has ever posted/sent) — not truncating the actual
  // export, since a partial "your data" download would be a correctness
  // problem in its own right, just capping how often it can be requested.
  const allowed = await checkRateLimit("dataExport", user.id);
  if (!allowed) {
    return { error: "rate_limited" as const, data: null };
  }

  // Hidden chats stay out of the file unless the PIN unlock is live: otherwise this download would hand over, to
  // anyone holding the signed-in phone, exactly what the PIN is there to keep back.
  const hidden: HiddenState = (await isHiddenUnlocked(user.id))
    ? { conversationIds: [], peerIds: [] }
    : await getHiddenState(user.id);

  const data = await prisma.user.findUnique({
    where: { id: user.id },
    // Internal security fields — a bcrypt hash, lockout/session-revocation
    // state — have no place in a user-facing "download your data" file that
    // could end up pasted somewhere (a support ticket, a forum) with the
    // hash still intact.
    omit: {
      passwordHash: true,
      sessionInvalidatedAt: true,
      failedLoginAttempts: true,
      failedLoginAt: true,
      lockedUntil: true,
      loginIssueResolvedAt: true,
      hiddenChatsPinHash: true,
      hiddenPinFailedAttempts: true,
      hiddenPinLockedUntil: true,
      emailOtpCodeHash: true,
      emailOtpExpires: true,
      emailOtpAttempts: true,
    },
    include: {
      posts: true,
      // Your collabs, with the one-off sessions scheduled on them from polls (times only).
      collabPosts: { include: { oneOffSessions: { select: { startsAt: true, pollId: true, createdAt: true } } } },
      // Polls you created (with their options), and your own votes with what each was for. Nobody else's votes.
      pollsCreated: { include: { options: { select: { id: true, text: true, startsAt: true, position: true } } } },
      pollVotes: {
        select: {
          createdAt: true,
          poll: { select: { id: true, question: true } },
          option: { select: { id: true, text: true, startsAt: true } },
        },
      },
      // Events: your own replies (Going / Maybe), the bring-list items you claimed, your attendance check-ins (not
      // which organizer ticked you), and the organizer updates you wrote that are still up. Your own data only.
      postRsvps: { select: { postId: true, status: true, createdAt: true, updatedAt: true } },
      eventBringClaims: { select: { postId: true, text: true, claimedAt: true } },
      eventAttendances: { select: { postId: true, walkIn: true, checkedInAt: true } },
      eventAnnouncements: {
        where: { deletedAt: null },
        select: { postId: true, text: true, createdAt: true, editedAt: true, recipientCount: true },
      },
      circleMemberships: { include: { circle: true } },
      sentConnections: { where: { targetId: { notIn: hidden.peerIds } } },
      receivedConnections: { where: { requesterId: { notIn: hidden.peerIds } } },
      // Deliberately NOT filtered by the collab group-chat block rule (collabChatVisibleWhere): a message you sent in a
      // collab's group chat that a block with the collab's author now hides from you is still your own data, and the
      // export only ever holds your own messages (no one else's, no chat name or member list).
      // A checklist you sent (the "Shopping list"; its message content is only the header line): its title and the rows
      // you wrote yourself, with their ticked state. Rows other members added are their text, not yours, so they stay out.
      sentMessages: {
        where: { conversationId: { notIn: hidden.conversationIds } },
        include: {
          checklist: {
            select: {
              title: true,
              createdAt: true,
              items: {
                where: { addedById: user.id },
                orderBy: { position: "asc" },
                select: { text: true, checkedAt: true, createdAt: true },
              },
            },
          },
        },
      },
      // Birthday wishes you sent (who to, which year); the wish itself is one of sentMessages. Your own "Share my
      // birthday" choice and recorded time zone are columns of this row.
      birthdayWishesSent: {
        where: { celebrantId: { notIn: hidden.peerIds } },
        select: { celebrantId: true, year: true, createdAt: true },
      },
      reportsFiled: true,
      // Games hub (/games): which puzzles of each game you have cleared (your own progress; nothing else is stored).
      gameProgress: { select: { gameKey: true, clearedPuzzleIds: true, createdAt: true, updatedAt: true } },
    },
  });
  // A private profile picture is stored as a same-origin path (/api/avatar/…); the file the user keeps gets the full
  // link to it on the site instead (it opens for them while signed in). A public URL is unchanged.
  if (data) data.avatarUrl = absoluteAvatarUrl(data.avatarUrl);
  if (!data) {
    return { error: null, data: JSON.stringify(data, null, 2) };
  }
  // Sent photos, videos and voice notes: links to the chat-media route (open while signed in and still in that chat),
  // never the stored file URL or storage key (src/lib/chat-media-export.ts).
  const exported = { ...data, sentMessages: data.sentMessages.map((m) => exportSentMessage(m)) };
  // Gifts sent and received, owned items, showcase, settings, self-declared occasions and challenges: the user's own,
  // only as the app shows them to them (src/lib/gift-export.ts), with the same hidden-chat rule and nobody blocked
  // either way named. Exact selects there; nothing from the gift tables rides on the `include` above.
  const giftsAndChallenges = await loadGiftExport(user.id, hidden);
  // Live stage invites sent and received (src/lib/live-invite-export.ts): the same naming, block and hidden-peer rules.
  const liveStageInvites = await loadLiveInviteExport(user.id, hidden);
  // Story likes given and received, on stories still up (src/lib/story-like-export.ts): the same naming, block and
  // hidden-peer rules.
  const storyLikes = await loadStoryLikeExport(user.id, hidden);
  // Shared Games hub matches (src/lib/games/match-export.ts): the same naming, block and hidden-peer rules.
  const gameMatches = await loadGameMatchExport(user.id, hidden);
  // Word Tiles group games (3-4 players, same file): this person's own status, seat and the public moves; nobody else
  // named, never a rack or the secret; a game with a hidden-chat peer left out unless the PIN unlock is live.
  const gameGroupMatches = await loadGroupMatchExport(user.id, hidden);
  // Ghost Racing runs this person shared to a Circle or Collab (src/lib/games/ghosts-data.ts): their own only.
  const gameGhosts = await loadGhostExport(user.id);
  if (hidden.conversationIds.length === 0 && hidden.peerIds.length === 0) {
    return {
      error: null,
      data: JSON.stringify({ ...exported, giftsAndChallenges, liveStageInvites, storyLikes, gameMatches, gameGroupMatches, gameGhosts }, null, 2),
    };
  }

  // A report names who it is about and, for a message, which one (plus its text, from a secret chat): one about a
  // hidden peer, or about a message in a hidden chat, is left out as well. Filtered here rather than in the query
  // because reportedUserId is nullable, and SQL's NOT IN would drop every report that has none.
  const reportedMessageIds = data.reportsFiled.filter((r) => r.targetType === "MESSAGE").map((r) => r.targetId);
  const hiddenMessageIds = new Set(
    reportedMessageIds.length > 0 && hidden.conversationIds.length > 0
      ? (
          await prisma.message.findMany({
            where: { id: { in: reportedMessageIds }, conversationId: { in: hidden.conversationIds } },
            select: { id: true },
          })
        ).map((m) => m.id)
      : [],
  );
  const reportsFiled = data.reportsFiled.filter(
    (r) =>
      !(r.reportedUserId && hidden.peerIds.includes(r.reportedUserId)) &&
      !(r.targetType === "USER" && hidden.peerIds.includes(r.targetId)) &&
      !(r.targetType === "MESSAGE" && hiddenMessageIds.has(r.targetId)),
  );
  return {
    error: null,
    data: JSON.stringify({ ...exported, reportsFiled, giftsAndChallenges, liveStageInvites, storyLikes, gameMatches, gameGroupMatches, gameGhosts }, null, 2),
  };
}

/**
 * A reversible, self-service pause: hides the profile and posts (both check
 * `status === "ACTIVE"`) without touching any data. Signing back in with a
 * verified email or working password flips status back to ACTIVE — see the
 * DEACTIVATED branches in password-auth.ts and lib/auth.ts's signIn callback.
 */
export async function deactivateAccount() {
  const user = await requireUser();
  await prisma.user.update({
    where: { id: user.id },
    data: { status: "DEACTIVATED", deactivatedAt: new Date(), sessionInvalidatedAt: new Date() },
  });
  // Native background upload tokens must not come back to life when the account is reactivated.
  await revokeBackgroundTokens(user.id);
  await signOut({ redirectTo: "/" });
}

/**
 * "Delete account". Irreversible, so it needs `proof` that it's the account holder (the password, or an emailed code
 * from requestAccountReauthCode: verifyAccountReauth); a stolen or borrowed session alone can't delete the account.
 * Answers `{ error }` when that proof is missing or wrong; on success it signs out and redirects.
 */
export async function deleteMyAccount(proof?: unknown) {
  const user = await requireUser();
  const reauth = await verifyAccountReauth(user.id, "delete", proof);
  if (!reauth.ok) {
    return { error: reauth.error };
  }
  // The App Review demo accounts are restored from /admin only (fixAppReviewDemoAccount); deleting one would break
  // review for the next submission.
  if (user.isAppReviewDemo) {
    return { error: APP_REVIEW_DEMO_REFUSED };
  }
  // Hard delete — never paywalled, never held hostage. Cascades handle
  // owned rows via the Prisma schema's onDelete: Cascade relations; the
  // files behind them are collected first and removed after (account-media.ts).
  const media = await collectAccountMedia(user.id, user.avatarUrl);
  // Shared Feed/Muse like counts (src/lib/like-groups.ts) this account's likes or posts were part of: recounted once
  // the cascade has removed them, so every member keeps one exact count.
  const likeGroups = await likeGroupsTouchedByUser(user.id);
  // Word Tiles group games this person hosts and that are in progress pass to another player first, so the cascade
  // doesn't delete everyone else's game (their own seat then counts as having left).
  await handOverGroupGamesBeforeAccountDeletion(user.id);
  // Groups this account is the only member of go with it, like a last member leaving (chat-media-cleanup.ts).
  const emptiedGroups = await groupsOnlyMemberOf(user.id);
  await prisma.user.delete({ where: { id: user.id } });
  await recomputeLikeGroups(likeGroups);
  await deleteAccountMedia(user.id, media);
  await deleteGroupsLeftEmpty(emptiedGroups);
  await signOut({ redirectTo: "/" });
}
