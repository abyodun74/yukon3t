import type { settingsEn } from "@/lib/i18n/en/settings";
import { serverUnreachable } from "@/lib/i18n/fr/common";

// "Inner Circle" and "Ambient" are feature names and stay as they are, like Circles and Muse.
export const settings: typeof settingsEn = {
  title: "Paramètres",
  signedInAs: "Compte connecté : {email}",
  editProfile: "Vous souhaitez modifier votre nom, votre bio, votre photo ou vos centres d'intérêt ? {link}.",
  editProfileLink: "Modifiez votre profil",
  faq: "Vous découvrez YuKon3t ou vous cherchez comment fonctionne quelque chose ? {link}.",
  faqLink: "Consultez la FAQ",
  passwordResetRequired: "Pour votre sécurité, veuillez choisir un nouveau mot de passe",
  saved: "Paramètres mis à jour.",
  errors: {
    username_taken: "Ce nom d'utilisateur est déjà pris. Essayez-en un autre.",
    current_password_invalid: "Le mot de passe actuel est incorrect.",
    same_password: "C'est votre mot de passe actuel. Pour votre sécurité, choisissez-en un autre.",
    rate_limited: "Trop de tentatives. Réessayez dans quelques minutes.",
    birthday_unavailable: "Le partage de l'anniversaire est réservé aux membres de 18 ans ou plus dont la date de naissance figure sur leur compte.",
    birth_date_invalid: "Choisissez votre date de naissance dans les listes.",
    birth_date_underage: "Vous devez avoir au moins {age} ans pour utiliser YuKon3t.",
    birth_date_confirm: "Cochez la case pour confirmer que votre date de naissance ne pourra plus être modifiée.",
    birth_date_already_set: "Votre date de naissance figure déjà sur votre compte et ne peut pas être modifiée.",
    demo_account: "Ceci est un compte de démonstration pour l'examen de l'App Store : cette action n'est pas possible depuis ce compte.",
    occasion_too_soon: "Vous avez déjà partagé ce type d'occasion ces 30 derniers jours.",
    other: "Veuillez vérifier les informations saisies.",
  },
  saving: "Enregistrement...",
  privacy: {
    heading: "Confidentialité",
    intro: "Détermine ce que peuvent voir les personnes qui ne font pas partie de vos relations.",
    postsVisibility: "Qui peut voir vos publications",
    public: "Toute personne connectée",
    connectionsOnly: "Mes relations uniquement",
    discoverable: "Afficher mon profil dans Découvrir",
    allowStoryReposts: "Autoriser les autres à republier mes stories",
    allowStoryRepostsHint: "Les personnes qui peuvent voir votre story peuvent en publier une copie dans leur fil, sur Muse ou dans un Circle, en vous citant. La copie reste après la disparition de votre story. Vous pouvez toujours republier les vôtres.",
    allowMuseDownloads: "Autoriser les autres à télécharger mes Muses",
    allowMuseDownloadsHint: "Les personnes qui peuvent voir vos Muses vidéo peuvent les enregistrer avec la marque yukon3t, ou les joindre en partageant depuis leur appareil. Un Muse avec une piste sonore ajoutée n'est jamais téléchargeable. Vous pouvez toujours télécharger les vôtres.",
    save: "Enregistrer les paramètres de confidentialité",
    hiddenChats: "Discussions masquées",
  },
  birthday: {
    heading: "Anniversaire",
    statusOn: "Partage de mon anniversaire : activé",
    statusOff: "Partage de mon anniversaire : désactivé",
    audience: "Qui reçoit le rappel",
    hint: "Activé par défaut, avec vos relations et les membres de vos Circles. Le jour de votre anniversaire, ils reçoivent un seul rappel discret (sans son ni vibration) à minuit dans leur propre fuseau horaire et peuvent vous envoyer leurs vœux par message. Seuls le jour et le mois sont partagés, jamais l'année ni votre âge. Les personnes bloquées ne le voient jamais. Vous pouvez le désactiver à tout moment et le réactiver plus tard.",
    connections: "Avec mes relations",
    circles: "Avec les membres de mes Circles",
    both: "Avec mes relations et les membres de mes Circles (par défaut)",
    save: "Enregistrer qui reçoit le rappel",
    turnOff: "Désactiver le partage de mon anniversaire",
    offHint: "Personne ne reçoit de rappel pour votre anniversaire. Vous avez changé d'avis ? Choisissez avec qui le partager et réactivez-le.",
    turnOn: "Activer le partage de mon anniversaire",
    unavailable: "Votre anniversaire n'est partagé qu'à partir de 18 ans ; d'ici là, personne ne reçoit de rappel. Vous pouvez le désactiver dès maintenant si vous préférez.",
    offUnavailable: "Personne ne reçoit de rappel pour votre anniversaire. Vous pourrez réactiver le partage à partir de 18 ans.",
    noBirthDate: "Votre date de naissance ne figure pas encore sur votre compte, donc personne ne reçoit de rappel pour votre anniversaire. Ajoutez-la ci-dessous pour commencer à le partager. Vous pouvez quand même désactiver le partage dès maintenant si vous préférez.",
    offNoBirthDate: "Personne ne reçoit de rappel pour votre anniversaire. Pour pouvoir activer le partage, ajoutez d'abord votre date de naissance ci-dessous.",
    // "Add your date of birth" (setBirthDateOnce): only for an account with none on it, and only once.
    addBirthDate: {
      heading: "Ajoutez votre date de naissance",
      intro: "Votre compte n'a pas encore de date de naissance. Le partage de l'anniversaire en a besoin.",
      warning: "Vous ne pouvez l'ajouter qu'une seule fois et elle ne pourra plus être modifiée ensuite : vérifiez-la bien. Seuls le jour et le mois sont montrés aux autres, jamais l'année ni votre âge.",
      label: "Date de naissance",
      ageHint: "Vous devez avoir au moins {age} ans pour utiliser YuKon3t.",
      confirm: "Je comprends que ma date de naissance ne pourra plus être modifiée une fois enregistrée.",
      save: "Enregistrer ma date de naissance",
    },
  },
  // Settings -> Gifts (digital gifts, src/lib/gifts.ts): shown only while gifts are on for the account.
  gifts: {
    heading: "Cadeaux",
    marketplaceLink: "Ouvrir le catalogue de cadeaux",
    intro:
      "Choisissez qui peut vous offrir des cadeaux. Si vous avez moins de 18 ans, vous ne recevez des cadeaux que de vos relations, jamais pendant un direct.",
    label: "Qui peut m'offrir des cadeaux",
    EVERYONE: "Tout le monde",
    CONNECTIONS: "Mes relations",
    NOBODY: "Personne",
    save: "Enregistrer les réglages des cadeaux",
    occasionsHeading: "Occasions",
    occasionsIntro: "Les occasions changent seulement les cadeaux suggérés en premier à qui veut vous en offrir un. Personne n'est jamais prévenu.",
    anniversaryOptIn: "L'anniversaire de notre lien",
    anniversaryHint: "Suggère des cadeaux à l'anniversaire d'un lien, seulement si vous et cette personne l'avez tous deux activé. Personne d'autre ne le voit.",
    cultureOccasions: "Suggestions d'occasions culturelles",
    cultureHint: "Laisse les jours fériés du pays de votre profil suggérer des cadeaux Culture et communauté. Les rappels de jours fériés doivent aussi être activés.",
    saveOccasions: "Enregistrer les réglages d'occasions",
    myOccasionsHeading: "Mes occasions",
    myOccasionsIntro: "Partagez quelque chose qui mérite d'être fêté. Pendant 7 jours, cela apparaît comme raison dans le choix de cadeaux des personnes qui peuvent vous en offrir. Personne n'est prévenu, et rien d'autre n'est conservé.",
    myOccasionsLabel: "Que fêtez-vous ?",
    declare: "Partager",
    remove: "Retirer",
    showing: "Visible cette semaine",
    none: "Rien de partagé pour le moment.",
    limitNote: "Une de chaque type tous les 30 jours.",
    occasionKinds: {
      GRADUATION: "Diplôme",
      NEW_JOB: "Nouvel emploi",
      ACHIEVEMENT: "Réussite",
      MILESTONE: "Étape importante",
    },
  },
  notifications: {
    heading: "Notifications",
    intro: "Recevez une notification pour les appels, les messages, les demandes de mise en relation, les commentaires et les mentions J'aime, même lorsque YuKon3t est fermé.",
    // Native app (push-notifications-toggle.tsx): the phone's own permission.
    nativeOn: "Les notifications sont activées sur ce téléphone. Pour changer leur son ou ce qui s'affiche sur l'écran de verrouillage, utilisez les réglages du téléphone.",
    nativeOff: "Les notifications sont désactivées sur ce téléphone : vous ne les voyez que dans l'application.",
    nativeDeniedAndroid:
      "Les notifications de YuKon3t sont bloquées sur ce téléphone : vous ne les voyez que dans l'application. Pour les activer, ouvrez Paramètres → Applications → YuKon3t → Notifications sur votre téléphone et autorisez-les.",
    nativeDeniedIos:
      "Les notifications de YuKon3t sont bloquées sur cet iPhone : vous ne les voyez que dans l'application. Touchez Ouvrir les Réglages, puis Notifications, et activez Autoriser les notifications.",
    openSettings: "Ouvrir les Réglages",
    unsupported:
      "Non disponible dans ce navigateur. Sur iPhone, utilisez l'application YuKon3t, ou ajoutez YuKon3t à votre écran d'accueil (Partager → Sur l'écran d'accueil) et ouvrez-le depuis là.",
    denied:
      "Les notifications de ce site sont bloquées dans les réglages de votre navigateur. Autorisez-les à cet endroit pour activer cette option.",
    turnOff: "Désactiver les notifications",
    enable: "Activer les notifications",
    newMembers: "Nouveaux membres",
    newMembersHint:
      "Me prévenir quand quelqu'un de nouveau rejoint YuKon3t et apparaît dans Découvrir. Votre téléphone en reçoit au plus une toutes les 12 heures ; les autres sont regroupées en une seule entrée dans vos notifications.",
    holidays: "Jours fériés",
    holidaysHint:
      "Me prévenir le matin des jours fériés et des journées marquantes de mon pays (celui de mon profil), comme la fête nationale ou la fête du Travail. Une seule notification discrète, sans son.",
    games: "Notifications de jeux",
    gamesHint:
      "Me prévenir quand quelqu'un m'invite à jouer à Quatre en ligne, au Morpion, aux Échecs, au Billard américain, au Snooker, aux Tuiles de mots ou au Bowling et quand c'est mon tour. Une fois ces notifications désactivées, les jeux n'envoient aucune notification ni alerte sur mon téléphone ; mes parties fonctionnent toujours et la page Jeux indique toujours à qui c'est le tour.",
    save: "Enregistrer",
  },
  language: {
    heading: "Langue",
    body: "Toute l'application, les écrans de connexion et la FAQ sont disponibles dans ces langues, et les notifications envoyées sur votre téléphone suivent celle que vous choisissez ici. Les pages juridiques sont en anglais.",
    autoTranslate: "Traduire automatiquement les publications, commentaires et messages dans ma langue",
    autoTranslateHint: "Désactivé : un bouton Traduire apparaît sous les textes écrits dans une autre langue. Activé : ils sont traduits dès qu'ils s'affichent, et « Voir l'original » reste à portée d'un geste. Pour être traduit, le texte est envoyé à notre fournisseur d'IA (OpenAI). Les discussions secrètes ne sont jamais traduites.",
    autoTranslateUnavailable: "La traduction est indisponible pour le moment.",
    save: "Enregistrer",
  },
  emoji: {
    heading: "Style des emojis",
    intro: "Choisissez l'apparence des emojis partout dans l'application : réactions, messages et publications.",
    styles: {
      native: "Natif",
      apple: "Apple (style 3D)",
      google: "Google",
      facebook: "Facebook (style 2.5D)",
      twitter: "Twitter/X",
    },
  },
  invite: {
    heading: "Inviter des amis",
    intro:
      "Envoyez le lien de l'application directement aux contacts de votre téléphone qui ne sont pas encore sur YuKon3t.",
  },
  blocked: {
    heading: "Comptes bloqués",
    intro:
      "Ces comptes ne peuvent ni vous écrire, ni vous appeler, ni entrer en relation avec vous, et vous ne les verrez pas dans Découvrir.",
    deleted: "Compte supprimé",
  },
  calls: {
    heading: "Appels",
    intro: "Utilisée pour les appels audio comme pour les appels vidéo.",
    ringtone: "Sonnerie",
    save: "Enregistrer la sonnerie",
    preview: "Écouter",
    ringtones: {
      CLASSIC: "Sonnerie classique",
      CHIME: "Carillon",
      DIGITAL: "Numérique",
      MARIMBA: "Marimba",
      PULSE: "Pulsation",
    },
  },
  signInMethod: {
    heading: "Méthode de connexion",
    withPassword:
      "Vous pouvez vous connecter avec votre nom d'utilisateur et votre mot de passe, ou avec le lien par e-mail.",
    withoutPassword:
      "Ajoutez un nom d'utilisateur et un mot de passe comme alternative au lien de connexion par e-mail.",
    username: "Nom d'utilisateur",
    usernameIs: "Nom d'utilisateur : {username}",
    currentPassword: "Mot de passe actuel",
    newPassword: "Nouveau mot de passe",
    password: "Mot de passe",
    signsOut: "Changer de mot de passe vous déconnecte de tous vos autres appareils.",
    update: "Mettre à jour le mot de passe",
    updating: "Mise à jour...",
    set: "Définir le mot de passe",
    setting: "Enregistrement...",
  },
  phone: {
    heading: "Vérification du téléphone",
    intro: "Facultatif : vérifier un numéro de téléphone améliore votre indice de confiance.",
    verified: "Téléphone vérifié : {number}",
  },
  data: {
    heading: "Vos données",
    stored:
      "Vos publications, photos, vidéos, messages, Circles et relations sont stockés sur nos serveurs, et non sur un appareil en particulier. En vous connectant sur un nouveau téléphone ou ordinateur avec la même adresse e-mail ou le même nom d'utilisateur, vous retrouvez donc tout automatiquement. Rien à déplacer ni à restaurer à la main.",
    exportIntro:
      "Vous pouvez aussi exporter au format JSON tout ce que nous détenons à votre sujet, à tout moment et gratuitement : une sauvegarde personnelle que vous conservez en dehors de YuKon3t.",
    export: "Exporter mes données",
    exportLimited: "Trop d'exports récemment. Réessayez dans un moment.",
    deactivateHeading: "Désactiver le compte",
    deactivateIntro:
      "Masque temporairement votre profil et vos publications. Rien n'est supprimé : reconnectez-vous à tout moment avec votre mot de passe ou le lien par e-mail pour le réactiver.",
    deactivate: "Désactiver mon compte",
    deactivateConfirm: "Oui, désactiver",
    deleteHeading: "Supprimer le compte",
    deleteIntro:
      "Supprime définitivement votre profil, vos publications, vos messages et les Circles qui vous appartiennent. Cette action est irréversible. Elle est toujours gratuite, et nous n'y mettons jamais d'obstacle.",
    delete: "Supprimer mon compte",
    deleteConfirm: "Oui, supprimer définitivement",
    cancel: "Annuler",
    reauth: {
      passwordPrompt: "Pour votre sécurité, saisissez votre mot de passe pour continuer.",
      passwordLabel: "Votre mot de passe",
      codePrompt: "Pour votre sécurité, nous allons envoyer un code à 6 chiffres à l'adresse e-mail de votre compte.",
      sendCode: "M'envoyer un code",
      sendAgain: "Envoyer un nouveau code",
      codeSent: "Nous vous avons envoyé un code par e-mail. Il expire dans 10 minutes.",
      codeLabel: "Code à 6 chiffres",
      exportConfirm: "Télécharger mes données",
      errors: {
        reauth_required: "Confirmez d'abord que c'est bien vous.",
        wrong_password: "Ce mot de passe n'est pas correct.",
        wrong_code: "Ce code n'est pas correct. Vérifiez l'e-mail et réessayez.",
        code_expired: "Ce code a expiré ou a déjà été utilisé. Demandez-en un nouveau.",
        rate_limited: "Trop de tentatives. Réessayez plus tard.",
        send_failed: "Impossible d'envoyer un code pour le moment. Réessayez dans un instant.",
      },
    },
  },
  verifyDevice: {
    usedBody:
      "Ce lien de vérification a expiré ou a déjà été utilisé. Relancez le changement de mot de passe depuis les Paramètres.",
    backToSettings: "Retour aux Paramètres",
    body: "Pour votre sécurité, saisissez le code à 6 chiffres que nous venons de vous envoyer par e-mail pour terminer le changement de mot de passe.",
    submit: "Confirmer le changement de mot de passe",
    cancel: "Annuler",
  },
  dataSaver: {
    heading: "Économiseur de données",
    intro: "Consomme moins de données mobiles et garde YuKon3t réactif sur une connexion lente ou instable : les vidéos du fil attendent que vous appuyiez sur lecture, les vidéos Muse voisines ne sont pas préchargées, le fil charge moins de publications à la fois et l’enregistrement de session pour les statistiques est désactivé.",
    options: {
      auto: "Automatique",
      on: "Activé",
      off: "Désactivé",
    },
    hints: {
      auto: "S’active tout seul quand votre connexion est lente ou que l’économiseur de données de votre téléphone est activé.",
      on: "Toujours activé sur cet appareil.",
      off: "Jamais activé, même sur une connexion lente.",
    },
    status: {
      good: "En ce moment : votre connexion semble correcte.",
      slow: "En ce moment : l’économiseur de données est activé.",
      offline: "En ce moment : vous êtes hors ligne.",
    },
    device: "Ce réglage est enregistré sur cet appareil uniquement.",
  },
  // Settings -> Suggested backgrounds (suggest-background-setting.tsx): a per-device preference.
  suggestBackgrounds: {
    heading: "Arrière-plans suggérés",
    intro: "Quand tu écris une publication ou une story en texte, YuKon3t peut suggérer une couleur d'arrière-plan adaptée, ou en ajouter une à une courte publication. Il ne regarde que ce que tu écris, sur ton appareil, et tu peux toujours la retirer.",
    label: "Suggérer des arrière-plans colorés pour les publications texte",
    hintOn: "Activé : une courte publication pour une occasion joyeuse (anniversaire, félicitations, amour, remerciements, salutation) reçoit un arrière-plan quand tu arrêtes d'écrire. Le reste reçoit une suggestion que tu peux toucher, et les sujets sensibles n'en reçoivent aucune.",
    hintOff: "Désactivé : aucun arrière-plan n'est suggéré ni ajouté.",
    device: "Enregistré sur cet appareil uniquement.",
  },
  ambient: {
    heading: "Ambient",
    intro:
      "Une poignée de personnes que vous connaissez vraiment et des instants spontanés plutôt que des publications travaillées. Ce n'est qu'une première base : pas encore de widget pour l'écran verrouillé.",
    manage: "Gérer l'Inner Circle",
    page: {
      intro:
        "Une présence au quotidien plutôt qu'une mise en scène : une poignée de personnes que vous connaissez vraiment et des instants spontanés plutôt que des publications travaillées. Il n'existe pas encore de widget pour l'écran verrouillé ou l'écran d'accueil, ni d'application pour montre (cela demande un développement natif que cette page ne peut pas assurer seule), mais tout ce qui suit fonctionne dès maintenant dans l'application et en constitue la base.",
      circleHeading: "Votre Inner Circle",
      circleIntro:
        "Les personnes présentes ici sont celles que votre fil Ambient (et un futur widget) afficherait. Ce n'est pas la même chose que vos abonnements.",
      momentHeading: "Partager un instant",
      momentIntro:
        "Une photo, une légende facultative : visible uniquement par les personnes qui vous comptent dans leur Inner Circle, et effacée au bout de 48 heures.",
      feedHeading: "Votre fil Ambient (aperçu)",
      feedIntro:
        "Ce que vous verriez de votre Inner Circle. Ce sont les mêmes données que celles que /api/ambient/feed renvoie pour un futur widget, affichées ici puisqu'aucun widget n'existe encore.",
      widgetHeading: "Pour un futur widget",
    },
    circle: {
      spots: "{count} places occupées sur {max}.",
      unnamed: "Sans nom",
      remove: "Retirer",
      addFrom: "Ajouter depuis vos relations",
      add: "Ajouter",
      empty:
        "Commencez par entrer en relation avec quelques personnes : l'Inner Circle ne fonctionne qu'avec de vraies relations acceptées.",
      errors: {
        rate_limited: "Trop de modifications à la fois. Patientez un instant, puis réessayez.",
        not_connected: "Vous ne pouvez ajouter qu'une personne avec laquelle vous êtes en relation.",
        limit_reached: "L'Inner Circle est limité à {max} personnes. Retirez d'abord quelqu'un.",
        other: "Une erreur s'est produite. Réessayez.",
      },
    },
    moment: {
      choosePhoto: "Choisir une photo",
      caption: "Ajouter une légende (facultatif)",
      sharing: "Partage en cours…",
      active:
        "Vos instants actifs : visibles par toute personne qui vous compte dans son Inner Circle, effacés au bout de 48 heures",
      delete: "Supprimer",
      errors: {
        type: "Utilisez une image JPEG, PNG ou WebP.",
        not_configured: "Les envois ne sont pas encore disponibles. Revenez bientôt.",
        network: serverUnreachable,
        upload: "L'envoi a échoué. Réessayez.",
        invalid: "Impossible de lire ce fichier. Réessayez.",
        rate_limited: "Trop d'instants à la fois. Patientez un peu, puis réessayez.",
        too_large: "L'image ne doit pas dépasser 25 Mo.",
        moderation: "Cette photo ne respecte pas nos règles de contenu et n'a pas été enregistrée.",
        server_error: "Une erreur s'est produite lors de l'enregistrement. Réessayez.",
        other: "Une erreur s'est produite.",
      },
    },
    feed: {
      empty:
        "Rien de la part de votre Inner Circle pour le moment. Les instants apparaissent ici (et apparaîtraient dans un futur widget) pendant 48 heures après leur partage.",
    },
    token: {
      heading: "Jeton d'accès du widget",
      intro:
        "Aucun widget d'écran verrouillé ni application pour montre n'existe encore : il s'agit seulement de l'identifiant dont ils auraient besoin. Gardez-le pour vous : toute personne qui le détient peut lire (mais pas publier) les instants de votre Inner Circle.",
      activeSince: "Activé : {when}",
      lastUsed: "dernière utilisation : {when}",
      copyNow: "Copiez-le maintenant : il ne sera plus affiché. En générer un nouveau révoque celui-ci.",
      copy: "Copier",
      copied: "Copié",
      generate: "Générer un jeton",
      generateNew: "Générer un nouveau jeton",
      revoke: "Révoquer",
    },
  },
};
