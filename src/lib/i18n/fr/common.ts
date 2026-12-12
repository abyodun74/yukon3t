// Standard French, formal "vous". Product names (YuKon3t, Circles, Collab Boards) stay as they are. The space before
// "?" and ":" is a non-breaking one (U+00A0), so the punctuation never wraps onto a line of its own.
// Under /messages: a chat is "discussion", and the people someone is connected with are "relations" (a request is a
// "demande de mise en relation"), because "connexion" already means both signing in and the network connection.
// A story stays "story", a post is "publication", a live stream "direct". Nothing agrees in gender with the reader
// or with a named person: "Abonnement actif", "{name} vous invite…", not a past participle.

export const captchaFailed =
  "La vérification de sécurité ne s'est pas terminée. Touchez de nouveau « Confirmez que vous êtes humain » et attendez qu'elle se termine avant de continuer. Avec une connexion lente, cela peut prendre jusqu'à une minute.";
export const captchaUnavailable =
  "Notre service de vérification de sécurité ne répond pas pour le moment, nous ne pouvons donc pas continuer. Le problème ne vient pas de votre téléphone ni de votre connexion : réessayez dans quelques minutes.";
export const phoneInvalid = "Ce numéro n'est pas valide pour le pays sélectionné. Vérifiez le pays et les chiffres.";
export const emailPlaceholder = "vous@exemple.com";

export const serverUnreachable = "Impossible de joindre le serveur. Vérifiez votre connexion, puis réessayez.";
export const newVersionAvailable = "Une nouvelle version de l'application est disponible. Actualisez la page pour continuer.";
// Also under messages.controls: the screens under /messages render these two controls as well.
export const passwordInput = { show: "Afficher le mot de passe", hide: "Masquer le mot de passe" };
export const multiSelect = {
  placeholder: "Rechercher et sélectionner...",
  noMatches: "Aucun résultat",
  remove: "Retirer {label}",
  selected: "{count}/{max} sélectionnés",
};

// Why a Story, Muse, Collab, share-in or upload failed, by the code posting-outcome.ts / upload-errors.ts give it. Each
// composer spreads this into its own errors map (its own words for too_large, moderation... win). `network` is ONLY a
// true failure to reach the server; a timeout, a storage refusal, a stalled upload and an offline device each have their
// own sentence.
export const postingErrors = {
  network: serverUnreachable,
  stale_deployment: newVersionAvailable,
  timeout: "Cela a pris trop de temps et a été arrêté. Réessayez.",
  server_error: "Un problème est survenu de notre côté. Réessayez dans un instant. Si c'était déjà publié, cela ne sera pas publié deux fois.",
  unauthorized: "Vous êtes déconnecté. Reconnectez-vous, puis réessayez.",
  forbidden: "Cette demande a été bloquée par sécurité et n'a pas été envoyée. Rechargez l'application et réessayez. Si cela continue, contactez l'assistance.",
  offline: "Vous êtes hors ligne. Reconnectez-vous, puis réessayez.",
  upload_timeout: "L'envoi s'est bloqué et a été arrêté. Réessayez, de préférence avec une connexion plus stable.",
  storage_unavailable: "Notre stockage de fichiers n'a pas répondu. Réessayez dans un instant.",
  storage_rejected: "L'envoi a été refusé, le fichier n'est donc pas passé. Choisissez-le à nouveau et réessayez.",
  presign_failed: "Impossible de lancer l'envoi. Réessayez dans un instant.",
  file_unreadable: "Cette photo ou vidéo ne peut plus être lue sur cet appareil. Choisissez-la à nouveau.",
  rate_limited: "Vous allez trop vite. Patientez un instant, puis réessayez.",
};

// Quiet status lines while a post is retried by itself (not errors).
export const postingRetrying = "Problème de connexion. Nouvelle tentative…";
export const postingWaiting = "Beaucoup d'envois à la fois. Courte pause, puis nouvelle tentative…";
