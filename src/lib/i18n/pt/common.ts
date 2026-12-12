// Brazilian Portuguese, "você". Product names (YuKon3t, Circles, Collab Boards) stay as they are. Under /messages a
// chat is "conversa" and the people someone is connected with are "conexões". A story stays "story", a post is
// "publicação", a live stream "transmissão ao vivo". A screen is referred to by the label the nav gives it
// ("Descobrir", "Configurações"), even while the screen itself is still English.

export const captchaFailed =
  "A verificação de segurança não terminou. Toque em “Confirme que você é humano” de novo e espere ela terminar antes de continuar. Em uma conexão lenta, isso pode levar até um minuto.";
export const captchaUnavailable =
  "Nosso serviço de verificação de segurança não está respondendo agora, então não podemos continuar. Não é um problema do seu celular nem da sua conexão — tente novamente em alguns minutos.";
export const phoneInvalid = "Esse número não é válido para o país selecionado. Confira o país e os dígitos.";
export const emailPlaceholder = "voce@exemplo.com";

export const serverUnreachable = "Não foi possível conectar ao servidor. Confira sua conexão e tente novamente.";
export const newVersionAvailable = "Há uma nova versão do aplicativo. Atualize a página para continuar.";
// Also under messages.controls: the screens under /messages render these two controls as well.
export const passwordInput = { show: "Mostrar senha", hide: "Ocultar senha" };
export const multiSelect = {
  placeholder: "Buscar e selecionar...",
  noMatches: "Nenhum resultado",
  remove: "Remover {label}",
  selected: "{count}/{max} selecionados",
};

// Why a Story, Muse, Collab, share-in or upload failed, by the code posting-outcome.ts / upload-errors.ts give it. Each
// composer spreads this into its own errors map (its own words for too_large, moderation... win). `network` is ONLY a
// true failure to reach the server; a timeout, a storage refusal, a stalled upload and an offline device each have their
// own sentence.
export const postingErrors = {
  network: serverUnreachable,
  stale_deployment: newVersionAvailable,
  timeout: "Demorou demais e foi interrompido. Tente novamente.",
  server_error: "Algo deu errado do nosso lado. Tente novamente em instantes. Se já foi publicado, não será publicado duas vezes.",
  unauthorized: "Você saiu da conta. Entre novamente e tente de novo.",
  forbidden: "Este pedido foi bloqueado por segurança e não foi enviado. Recarregue o app e tente de novo. Se continuar, fale com o suporte.",
  offline: "Você está sem conexão. Reconecte-se e tente novamente.",
  upload_timeout: "O envio travou e foi interrompido. Tente novamente, de preferência com uma conexão mais estável.",
  storage_unavailable: "Nosso armazenamento de arquivos não respondeu. Tente novamente em instantes.",
  storage_rejected: "O envio foi recusado, então o arquivo não foi enviado. Escolha-o novamente e tente de novo.",
  presign_failed: "Não foi possível iniciar o envio. Tente novamente em instantes.",
  file_unreadable: "Esta foto ou vídeo não pode mais ser lido neste dispositivo. Escolha-o novamente.",
  rate_limited: "Você está fazendo isso rápido demais. Aguarde um momento e tente novamente.",
};

// Quiet status lines while a post is retried by itself (not errors).
export const postingRetrying = "Problemas de conexão. Tentando novamente…";
export const postingWaiting = "Muita coisa ao mesmo tempo. Aguardando um instante e tentando de novo…";
