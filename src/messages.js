// -----------------------------------------------------------------------------
// Every message this integration shows to the user, in the four languages of
// Gladys (en, fr, de, es).
//
// Gathered here rather than inline in `index.js`: a message added in English
// only would show up in English in a German interface, and keeping them side by
// side is what makes a missing translation visible in review. The manifest test
// checks that every entry carries the four languages.
//
// The connection status and the action results take a `{ en, fr, de, es }`
// object; Gladys picks the user's language and falls back to English.
// -----------------------------------------------------------------------------

/**
 * An error whose `message` is a multi-language object instead of a string.
 *
 * A message RETURNED by an action shows in green under its button, a THROWN one
 * in red. The SDK relays `message` untouched and the Configuration screen picks
 * the user's language in it, as it does for a success: the red message is
 * translated too. The logs keep the English text.
 */
export class ActionFailure extends Error {
  /** @param {{ en: string, fr: string, de: string, es: string }} text - The message. */
  constructor(text) {
    super(text.en);
    this.name = 'ActionFailure';
    this.message = text;
  }

  toString() {
    return `${this.name}: ${this.message.en}`;
  }
}

/**
 * Fail an action: the message shows in red under the button, in the user's
 * language.
 * @param {{ en: string, fr: string, de: string, es: string }} message - The message.
 * @returns {never} Always throws.
 * @example
 * fail(MESSAGES.noCameraCreated);
 */
export function fail(message) {
  throw new ActionFailure(message);
}

/**
 * Messages without parameters, and builders for the ones that carry values.
 * Values (camera names, error codes) are never translated.
 */
export const MESSAGES = {
  sweepHint: {
    en: 'You can also turn on the search of the whole local network, in the Advanced section.',
    fr: 'Vous pouvez aussi activer la recherche sur tout le réseau local, dans la section Avancé.',
    de: 'Sie können auch die Suche im gesamten lokalen Netzwerk einschalten, im Bereich „Erweitert“.',
    es: 'También puede activar la búsqueda en toda la red local, en la sección Avanzado.',
  },
  notConfigured: {
    en: 'Fill in the username and password of your cameras to find them.',
    fr: "Renseignez l'identifiant et le mot de passe de vos caméras pour les trouver.",
    de: 'Geben Sie den Benutzernamen und das Passwort Ihrer Kameras ein, um sie zu finden.',
    es: 'Introduzca el usuario y la contraseña de sus cámaras para encontrarlas.',
  },
  noCameraFound: {
    en: 'No camera found. Check that your cameras are powered on and reachable from Gladys, or enter their addresses manually.',
    fr: 'Aucune caméra trouvée. Vérifiez que vos caméras sont allumées et joignables depuis Gladys, ou saisissez leurs adresses manuellement.',
    de: 'Keine Kamera gefunden. Prüfen Sie, ob Ihre Kameras eingeschaltet und von Gladys aus erreichbar sind, oder geben Sie ihre Adressen manuell ein.',
    es: 'No se ha encontrado ninguna cámara. Compruebe que sus cámaras estén encendidas y sean accesibles desde Gladys, o introduzca sus direcciones manualmente.',
  },
  initFailed: {
    en: 'Initialization failed, check the integration logs.',
    fr: "L'initialisation a échoué, consultez les logs de l'intégration.",
    de: 'Die Initialisierung ist fehlgeschlagen, prüfen Sie die Protokolle der Integration.',
    es: 'La inicialización ha fallado, consulte los registros de la integración.',
  },
  testNotConfigured: {
    en: 'Fill in the username and password of your cameras first.',
    fr: "Renseignez d'abord l'identifiant et le mot de passe de vos caméras.",
    de: 'Geben Sie zuerst den Benutzernamen und das Passwort Ihrer Kameras ein.',
    es: 'Introduzca primero el usuario y la contraseña de sus cámaras.',
  },
  testNoAnswer: {
    en: 'No camera answered. Check that your cameras are powered on and on the same network as Gladys, or enter their addresses under "Camera addresses".',
    fr: "Aucune caméra n'a répondu. Vérifiez que vos caméras sont allumées et sur le même réseau que Gladys, ou saisissez leurs adresses dans « Adresses des caméras ».",
    de: 'Keine Kamera hat geantwortet. Prüfen Sie, ob Ihre Kameras eingeschaltet und im selben Netzwerk wie Gladys sind, oder geben Sie ihre Adressen unter „Kameraadressen“ ein.',
    es: 'Ninguna cámara ha respondido. Compruebe que sus cámaras estén encendidas y en la misma red que Gladys, o introduzca sus direcciones en «Direcciones de las cámaras».',
  },
  testAuthRefused: {
    en: 'Connection refused: check the username and password of your cameras.',
    fr: "Connexion refusée : vérifiez l'identifiant et le mot de passe de vos caméras.",
    de: 'Verbindung abgelehnt: Prüfen Sie den Benutzernamen und das Passwort Ihrer Kameras.',
    es: 'Conexión rechazada: compruebe el usuario y la contraseña de sus cámaras.',
  },
  noPtzCamera: {
    en: 'No camera with PTZ presets was found. Only motorized cameras have them.',
    fr: 'Aucune caméra avec des positions PTZ trouvée. Seules les caméras motorisées en possèdent.',
    de: 'Keine Kamera mit PTZ-Positionen gefunden. Nur motorisierte Kameras besitzen welche.',
    es: 'No se ha encontrado ninguna cámara con posiciones PTZ. Solo las cámaras motorizadas las tienen.',
  },
  noCameraCreated: {
    en: 'No camera created yet. Run a scan from the Discover screen first.',
    fr: "Aucune caméra créée pour l'instant. Lancez d'abord un scan depuis l'écran Découverte.",
    de: 'Noch keine Kamera angelegt. Starten Sie zuerst eine Suche im Bildschirm „Entdecken“.',
    es: 'Todavía no se ha creado ninguna cámara. Lance primero una búsqueda desde la pantalla Descubrir.',
  },
};

/**
 * Build the result of a successful connection test.
 * @param {number} count - How many cameras answered.
 * @param {object} details - Per-language summaries, already joined.
 * @returns {object} The multi-language message.
 * @example
 * testOk(2, { en: 'Garden (...)', fr: 'Jardin (...)', de: '...', es: '...' });
 */
export function testOk(count, details) {
  return {
    en: `Connection OK: ${count} camera(s) found — ${details.en}.`,
    fr: `Connexion OK : ${count} caméra(s) trouvée(s) — ${details.fr}.`,
    de: `Verbindung OK: ${count} Kamera(s) gefunden — ${details.de}.`,
    es: `Conexión correcta: ${count} cámara(s) encontrada(s) — ${details.es}.`,
  };
}

/**
 * Build the message for cameras that exist but keep their API closed.
 *
 * Its own message rather than "no camera found": the camera is right there,
 * often already streaming over RTSP, and what is missing is one switch in the
 * Reolink app that the user would otherwise never think of. Battery cameras
 * usually have no such switch at all (no server or port settings in the app):
 * said too, or their owner looks for a menu that does not exist.
 * @param {string[]} addresses - The addresses that did not answer.
 * @returns {object} The multi-language message.
 * @example
 * apiUnreachable(['192.168.1.42']);
 */
export function apiUnreachable(addresses) {
  const list = addresses.join(', ');
  return {
    en: `No answer from ${list}. Check the address, then in the Reolink app enable HTTP or HTTPS (Settings → Network → Advanced → Server settings): RTSP alone is not enough. A battery-powered camera usually has no such menu: it then needs a Reolink Home Hub.`,
    fr: `Aucune réponse de ${list}. Vérifiez l'adresse, puis dans l'application Reolink activez HTTP ou HTTPS (Paramètres → Réseau → Avancé → Paramètres du serveur) : RTSP seul ne suffit pas. Une caméra sur batterie n'a généralement pas ce menu : il faut alors passer par un Home Hub Reolink.`,
    de: `Keine Antwort von ${list}. Prüfen Sie die Adresse und aktivieren Sie dann in der Reolink-App HTTP oder HTTPS (Einstellungen → Netzwerk → Erweitert → Servereinstellungen): RTSP allein reicht nicht. Eine Kamera mit Akku hat dieses Menü meist nicht: Sie braucht dann einen Reolink Home Hub.`,
    es: `Sin respuesta de ${list}. Compruebe la dirección y, en la aplicación Reolink, active HTTP o HTTPS (Ajustes → Red → Avanzado → Ajustes del servidor): RTSP por sí solo no basta. Una cámara con batería no suele tener este menú: necesita entonces un Home Hub de Reolink.`,
  };
}

/**
 * Name the cameras that refused the username or password.
 *
 * With the addresses: cameras with different passwords otherwise leave a
 * message that never says which one to fix.
 * @param {string[]} addresses - The addresses that refused the login.
 * @returns {object} The multi-language message.
 * @example
 * authRefused(['192.168.1.42']);
 */
export function authRefused(addresses) {
  const list = addresses.join(', ');
  return {
    en: `Username or password refused by ${list}. Check them, or enter the account of each camera under "Accounts per camera".`,
    fr: `Identifiant ou mot de passe refusé par ${list}. Vérifiez-les, ou indiquez le compte de chaque caméra dans « Comptes par caméra ».`,
    de: `Benutzername oder Passwort von ${list} abgelehnt. Prüfen Sie sie, oder geben Sie das Konto jeder Kamera unter „Konten pro Kamera“ ein.`,
    es: `Usuario o contraseña rechazados por ${list}. Compruébelos, o introduzca la cuenta de cada cámara en «Cuentas por cámara».`,
  };
}

/**
 * Name the cameras found while no username or password is filled in.
 *
 * The search needs no password: telling what it found shows that it works,
 * and what is missing to add the cameras.
 * @param {string[]} addresses - The addresses where a Reolink answered.
 * @returns {object} The multi-language message.
 * @example
 * passwordNeeded(['192.168.1.42']);
 */
export function passwordNeeded(addresses) {
  const list = addresses.join(', ');
  return {
    en: `Reolink camera(s) found at ${list}. Fill in the username and password of your cameras to read what they can do and add them to Gladys.`,
    fr: `Caméra(s) Reolink trouvée(s) à ${list}. Renseignez l'identifiant et le mot de passe de vos caméras pour lire leurs fonctionnalités et les ajouter à Gladys.`,
    de: `Reolink-Kamera(s) unter ${list} gefunden. Geben Sie den Benutzernamen und das Passwort Ihrer Kameras ein, um ihre Funktionen zu lesen und sie zu Gladys hinzuzufügen.`,
    es: `Cámara(s) Reolink encontrada(s) en ${list}. Introduzca el usuario y la contraseña de sus cámaras para leer sus funciones y añadirlas a Gladys.`,
  };
}

/**
 * Point out the battery cameras found, which Gladys cannot add as they are.
 * @param {{ ip: string, battery: number|null }[]} cameras - The cameras found.
 * @returns {object} The multi-language message.
 * @example
 * batteryOnly([{ ip: '192.168.1.42', battery: 97 }]);
 */
export function batteryOnly(cameras) {
  // English writes "97%", the other three languages "97 %".
  const list = (word, percent = ' %') =>
    cameras
      .map(({ ip, battery }) => (battery === null ? ip : `${ip} (${word} ${battery}${percent})`))
      .join(', ');
  return {
    en: `Reolink battery camera(s) found at ${list('battery', '%')}. They only answer the Reolink app: Gladys cannot add them as they are.`,
    fr: `Caméra(s) Reolink sur batterie trouvée(s) à ${list('batterie')}. Elles ne répondent qu'à l'application Reolink : Gladys ne peut pas les ajouter telles quelles.`,
    de: `Reolink-Akkukamera(s) unter ${list('Akku')} gefunden. Sie antworten nur der Reolink-App: Gladys kann sie so nicht hinzufügen.`,
    es: `Cámara(s) Reolink con batería encontrada(s) en ${list('batería')}. Solo responden a la aplicación Reolink: Gladys no puede añadirlas tal cual.`,
  };
}

/**
 * Point out the Reolink devices found with HTTP and HTTPS off.
 *
 * They answer the Reolink app, so they ARE there: what is missing is the server
 * this integration talks to, and the switch is in the Reolink app.
 * @param {string[]} addresses - The addresses found by the network sweep.
 * @returns {object} The multi-language message.
 * @example
 * apiOff(['192.168.1.42']);
 */
export function apiOff(addresses) {
  const list = addresses.join(', ');
  return {
    en: `Reolink device(s) found at ${list}, with HTTP and HTTPS off. In the Reolink app, turn on HTTP or HTTPS (Settings → Network → Advanced → Server settings), plus RTSP for the live view and ONVIF for instant detections.`,
    fr: `Appareil(s) Reolink trouvé(s) à ${list}, avec HTTP et HTTPS désactivés. Dans l'application Reolink, activez HTTP ou HTTPS (Paramètres → Réseau → Avancé → Paramètres du serveur), ainsi que RTSP pour la vidéo en direct et ONVIF pour les détections instantanées.`,
    de: `Reolink-Gerät(e) unter ${list} gefunden, mit deaktiviertem HTTP und HTTPS. Aktivieren Sie in der Reolink-App HTTP oder HTTPS (Einstellungen → Netzwerk → Erweitert → Servereinstellungen), dazu RTSP für das Livebild und ONVIF für sofortige Erkennungen.`,
    es: `Dispositivo(s) Reolink encontrado(s) en ${list}, con HTTP y HTTPS desactivados. En la aplicación Reolink, active HTTP o HTTPS (Ajustes → Red → Avanzado → Ajustes del servidor), además de RTSP para el vídeo en directo y ONVIF para las detecciones instantáneas.`,
  };
}

/**
 * Put several multi-language messages one after the other.
 * @param {...object} messages - Messages `{ en, fr, de, es }`.
 * @returns {object} One message, the sentences of each language joined.
 * @example
 * joinMessages(apiUnreachable(['192.168.1.42']), apiOff(['192.168.1.43']));
 */
export function joinMessages(...messages) {
  return Object.fromEntries(
    Object.keys(messages[0]).map((language) => [
      language,
      messages.map((message) => message[language]).join(' '),
    ]),
  );
}

/**
 * Build the result of a failed connection test.
 * @param {string} reason - The technical reason, left untranslated.
 * @returns {object} The multi-language message.
 * @example
 * testFailed('REOLINK_TIMEOUT');
 */
export function testFailed(reason) {
  return {
    en: `Connection failed: ${reason}`,
    fr: `Échec de la connexion : ${reason}`,
    de: `Verbindung fehlgeschlagen: ${reason}`,
    es: `Error de conexión: ${reason}`,
  };
}

/**
 * The per-camera notes of the connection test: what is worth knowing about a
 * camera beyond "it answered", in each language.
 */
export const CAMERA_NOTES = {
  onvif: {
    en: 'instant detections (ONVIF)',
    fr: 'détections instantanées (ONVIF)',
    de: 'sofortige Erkennungen (ONVIF)',
    es: 'detecciones instantáneas (ONVIF)',
  },
  polled: {
    en: 'detections checked periodically',
    fr: 'détections vérifiées périodiquement',
    de: 'Erkennungen werden regelmäßig abgefragt',
    es: 'detecciones comprobadas periódicamente',
  },
  rtspDisabled: {
    en: 'RTSP disabled: no live view',
    fr: 'RTSP désactivé : pas de vidéo en direct',
    de: 'RTSP deaktiviert: keine Live-Ansicht',
    es: 'RTSP desactivado: sin vídeo en directo',
  },
};

/**
 * Build the list of saved PTZ presets.
 * @param {Array<{ name: string, presets: Array<{ id: number, name: string }>|null, error?: string }>} cameras -
 * One entry per camera: its presets, or null with an error when unreadable.
 * @returns {object} The multi-language message.
 * @example
 * presetList([{ name: 'Gate', presets: [{ id: 1, name: 'Door' }] }]);
 */
export function presetList(cameras) {
  const words = {
    en: { title: 'Saved presets', none: 'no preset saved yet', unreadable: 'unreadable' },
    fr: {
      title: 'Positions enregistrées',
      none: 'aucune position enregistrée',
      unreadable: 'illisible',
    },
    de: {
      title: 'Gespeicherte Positionen',
      none: 'noch keine Position gespeichert',
      unreadable: 'nicht lesbar',
    },
    es: {
      title: 'Posiciones guardadas',
      none: 'ninguna posición guardada todavía',
      unreadable: 'ilegible',
    },
  };
  return Object.fromEntries(
    Object.entries(words).map(([language, word]) => {
      const lines = cameras.map((camera) => {
        if (!camera.presets) {
          return `${camera.name}: ${word.unreadable} (${camera.error})`;
        }
        if (camera.presets.length === 0) {
          return `${camera.name}: ${word.none}`;
        }
        return `${camera.name}: ${camera.presets.map((preset) => `${preset.id} = ${preset.name}`).join(', ')}`;
      });
      return [language, `${word.title} — ${lines.join(' | ')}`];
    }),
  );
}

/**
 * Build the result of the "refresh the images" action.
 * @param {number} published - How many images were published.
 * @param {string[]} failures - The cameras that could not be captured.
 * @returns {object} The multi-language message.
 * @example
 * refreshResult(2, ['Garage']);
 */
export function refreshResult(published, failures) {
  const failed = failures.join(', ');
  if (failures.length === 0) {
    return {
      en: `${published} image(s) refreshed.`,
      fr: `${published} image(s) rafraîchie(s).`,
      de: `${published} Bild(er) aktualisiert.`,
      es: `${published} imagen(es) actualizada(s).`,
    };
  }
  return {
    en: `${published} image(s) refreshed. Failed: ${failed}.`,
    fr: `${published} image(s) rafraîchie(s). Échec : ${failed}.`,
    de: `${published} Bild(er) aktualisiert. Fehlgeschlagen: ${failed}.`,
    es: `${published} imagen(es) actualizada(s). Error: ${failed}.`,
  };
}
