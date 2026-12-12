// Standard German, informal "du". Product names (YuKon3t, Circles, Collab Boards, Muse, Story) stay as they are.
// Under /messages the people someone is connected with are "Kontakte" (a request is a "Kontaktanfrage"), because
// "Verbindung" already means the network connection. A post is "Beitrag", a live stream "Livestream", a chat "Chat".
// A screen is referred to by the label the nav gives it ("Entdecken", "Einstellungen"), even while the screen itself
// is still English. A state of the reader ("Abo aktiv") is worded without a gendered form. Muse is neuter
// ("ein Muse", "die Muses"), Circle masculine ("der Circle"), Story feminine ("die Story", "die Stories").
// Quotation marks are „…“.

export const captchaFailed =
  "Die Sicherheitsprüfung wurde nicht abgeschlossen. Tippe noch einmal auf „Bestätige, dass du ein Mensch bist“ und warte, bis sie fertig ist, bevor du weitermachst. Bei einer langsamen Verbindung kann das bis zu einer Minute dauern.";
export const captchaUnavailable =
  "Unser Dienst für die Sicherheitsprüfung antwortet gerade nicht, deshalb können wir nicht fortfahren. Das liegt nicht an deinem Handy oder deiner Verbindung: Versuche es in ein paar Minuten noch einmal.";
export const phoneInvalid = "Diese Nummer ist für das ausgewählte Land nicht gültig. Prüfe das Land und die Ziffern.";
export const emailPlaceholder = "du@beispiel.de";

export const serverUnreachable = "Wir konnten den Server nicht erreichen. Prüfe deine Verbindung und versuche es noch einmal.";
export const newVersionAvailable = "Es gibt eine neue Version der App. Lade die Seite neu, um fortzufahren.";
// Also under messages.controls: the screens under /messages render these two controls as well.
export const passwordInput = { show: "Passwort anzeigen", hide: "Passwort verbergen" };
export const multiSelect = {
  placeholder: "Suchen und auswählen...",
  noMatches: "Keine Treffer",
  remove: "{label} entfernen",
  selected: "{count}/{max} ausgewählt",
};

// Why a Story, Muse, Collab, share-in or upload failed, by the code posting-outcome.ts / upload-errors.ts give it. Each
// composer spreads this into its own errors map (its own words for too_large, moderation... win). `network` is ONLY a
// true failure to reach the server; a timeout, a storage refusal, a stalled upload and an offline device each have their
// own sentence.
export const postingErrors = {
  network: serverUnreachable,
  stale_deployment: newVersionAvailable,
  timeout: "Das hat zu lange gedauert und wurde abgebrochen. Versuche es noch einmal.",
  server_error: "Auf unserer Seite ist etwas schiefgelaufen. Versuche es gleich noch einmal. Falls es schon veröffentlicht wurde, wird es nicht doppelt veröffentlicht.",
  unauthorized: "Du bist abgemeldet. Melde dich wieder an und versuche es dann noch einmal.",
  forbidden: "Diese Anfrage wurde aus Sicherheitsgründen blockiert und nicht gesendet. Lade die App neu und versuche es noch einmal. Wenn es weiter passiert, wende dich an den Support.",
  offline: "Du bist offline. Stelle die Verbindung wieder her und versuche es dann noch einmal.",
  upload_timeout: "Der Upload hat sich festgefahren und wurde abgebrochen. Versuche es noch einmal, am besten mit einer stabileren Verbindung.",
  storage_unavailable: "Unser Dateispeicher hat nicht geantwortet. Versuche es gleich noch einmal.",
  storage_rejected: "Der Upload wurde abgelehnt, die Datei ist also nicht angekommen. Wähle sie erneut aus und versuche es noch einmal.",
  presign_failed: "Der Upload konnte nicht gestartet werden. Versuche es gleich noch einmal.",
  file_unreadable: "Dieses Foto oder Video lässt sich auf diesem Gerät nicht mehr lesen. Wähle es erneut aus.",
  rate_limited: "Du machst das zu schnell. Warte einen Moment und versuche es dann noch einmal.",
};

// Quiet status lines while a post is retried by itself (not errors).
export const postingRetrying = "Verbindungsprobleme. Neuer Versuch…";
export const postingWaiting = "Viele Vorgänge auf einmal. Kurz warten, dann neuer Versuch…";
