// Italian, informal "tu". Product names (YuKon3t, Circles, Collab Boards) stay as they are.
// Under /messages the people someone is connected with are "contatti" (a request is a "richiesta di contatto"),
// because "connessione" already means the network connection. A story is "storia", a post "post", a live
// stream "diretta". A screen is referred to by the label the nav gives it ("Scopri", "Impostazioni"), even
// while the screen itself is still English. A state of the reader ("Abbonamento attivo") is worded without a
// gendered participle.

export const captchaFailed =
  "La verifica di sicurezza non è stata completata. Tocca «Verifica di essere umano» di nuovo e aspetta che finisca prima di continuare. Con una connessione lenta può volerci fino a un minuto.";
export const captchaUnavailable =
  "Il nostro servizio di verifica di sicurezza non risponde in questo momento, quindi non possiamo continuare. Non dipende dal tuo telefono né dalla tua connessione: riprova tra qualche minuto.";
export const phoneInvalid = "Questo numero non è valido per il paese selezionato. Controlla il paese e le cifre.";
export const emailPlaceholder = "tu@esempio.com";

export const serverUnreachable = "Non siamo riusciti a connetterci al server. Controlla la connessione e riprova.";
export const newVersionAvailable = "È disponibile una nuova versione dell'app. Aggiorna la pagina per continuare.";
// Also under messages.controls: the screens under /messages render these two controls as well.
export const passwordInput = { show: "Mostra password", hide: "Nascondi password" };
export const multiSelect = {
  placeholder: "Cerca e seleziona...",
  noMatches: "Nessun risultato",
  remove: "Rimuovi {label}",
  selected: "{count}/{max} selezionati",
};

// Why a Story, Muse, Collab, share-in or upload failed, by the code posting-outcome.ts / upload-errors.ts give it. Each
// composer spreads this into its own errors map (its own words for too_large, moderation... win). `network` is ONLY a
// true failure to reach the server; a timeout, a storage refusal, a stalled upload and an offline device each have their
// own sentence.
export const postingErrors = {
  network: serverUnreachable,
  stale_deployment: newVersionAvailable,
  timeout: "Ci ha messo troppo ed è stato interrotto. Riprova.",
  server_error: "Qualcosa è andato storto da parte nostra. Riprova tra un attimo. Se era già stato pubblicato, non verrà pubblicato due volte.",
  unauthorized: "Sei uscito dall'account. Accedi di nuovo, poi riprova.",
  forbidden: "Questa richiesta è stata bloccata per sicurezza e non è stata inviata. Ricarica l'app e riprova. Se succede ancora, contatta l'assistenza.",
  offline: "Sei offline. Riconnettiti, poi riprova.",
  upload_timeout: "Il caricamento si è bloccato ed è stato interrotto. Riprova, meglio con una connessione più stabile.",
  storage_unavailable: "Il nostro archivio file non ha risposto. Riprova tra un attimo.",
  storage_rejected: "Il caricamento è stato rifiutato, quindi il file non è passato. Sceglilo di nuovo e riprova.",
  presign_failed: "Non è stato possibile avviare il caricamento. Riprova tra un attimo.",
  file_unreadable: "Questa foto o questo video non si può più leggere su questo dispositivo. Sceglilo di nuovo.",
  rate_limited: "Lo stai facendo troppo in fretta. Aspetta un momento, poi riprova.",
};

// Quiet status lines while a post is retried by itself (not errors).
export const postingRetrying = "Problemi di connessione. Nuovo tentativo…";
export const postingWaiting = "Molte azioni insieme. Attendo un momento e riprovo…";
