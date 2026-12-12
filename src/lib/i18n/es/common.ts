// Neutral Latin American Spanish, informal "tú". Product names (YuKon3t, Circles, Collab Boards) stay as they are.
// Under /messages the people someone is connected with are "contactos" (a request is a "solicitud de contacto"),
// because "conexión" already means the network connection. A story is "historia", a post "publicación", a live
// stream "transmisión en vivo". A screen is referred to by the label the nav gives it ("Descubrir", "Ajustes"), even
// while the screen itself is still English. A state of the reader ("Suscripción activa") is worded without a
// gendered participle.

export const captchaFailed =
  "La verificación de seguridad no terminó. Toca «Verifica que eres humano» otra vez y espera a que termine antes de continuar. Con una conexión lenta puede tardar hasta un minuto.";
export const captchaUnavailable =
  "Nuestro servicio de verificación de seguridad no responde en este momento, así que no podemos continuar. No es un problema de tu teléfono ni de tu conexión: inténtalo de nuevo en unos minutos.";
export const phoneInvalid = "Ese número no es válido para el país seleccionado. Revisa el país y los dígitos.";
export const emailPlaceholder = "tu@ejemplo.com";

export const serverUnreachable = "No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.";
export const newVersionAvailable = "Hay una nueva versión de la aplicación. Actualiza la página para continuar.";
// Also under messages.controls: the screens under /messages render these two controls as well.
export const passwordInput = { show: "Mostrar contraseña", hide: "Ocultar contraseña" };
export const multiSelect = {
  placeholder: "Buscar y seleccionar...",
  noMatches: "Sin resultados",
  remove: "Quitar {label}",
  selected: "{count}/{max} seleccionados",
};

// Why a Story, Muse, Collab, share-in or upload failed, by the code posting-outcome.ts / upload-errors.ts give it. Each
// composer spreads this into its own errors map (its own words for too_large, moderation... win). `network` is ONLY a
// true failure to reach the server; a timeout, a storage refusal, a stalled upload and an offline device each have their
// own sentence.
export const postingErrors = {
  network: serverUnreachable,
  stale_deployment: newVersionAvailable,
  timeout: "Tardó demasiado y se detuvo. Inténtalo de nuevo.",
  server_error: "Algo salió mal por nuestra parte. Inténtalo de nuevo en un momento. Si ya se publicó, no se publicará dos veces.",
  unauthorized: "Cerraste sesión. Inicia sesión de nuevo e inténtalo otra vez.",
  forbidden: "Esta solicitud se bloqueó por seguridad y no se envió. Recarga la app e inténtalo otra vez. Si sigue pasando, contacta con soporte.",
  offline: "Estás sin conexión. Vuelve a conectarte e inténtalo de nuevo.",
  upload_timeout: "La subida se quedó atascada y se detuvo. Inténtalo de nuevo, mejor con una conexión más estable.",
  storage_unavailable: "Nuestro almacenamiento de archivos no respondió. Inténtalo de nuevo en un momento.",
  storage_rejected: "Se rechazó la subida, así que el archivo no pasó. Elígelo de nuevo y reinténtalo.",
  presign_failed: "No se pudo iniciar la subida. Inténtalo de nuevo en un momento.",
  file_unreadable: "Esta foto o video ya no se puede leer en este dispositivo. Elígelo de nuevo.",
  rate_limited: "Estás haciendo eso demasiado rápido. Espera un momento e inténtalo de nuevo.",
};

// Quiet status lines while a post is retried by itself (not errors).
export const postingRetrying = "Hay problemas de conexión. Reintentando…";
export const postingWaiting = "Muchas acciones a la vez. Esperando un momento y volviendo a intentarlo…";
