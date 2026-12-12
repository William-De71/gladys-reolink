// -----------------------------------------------------------------------------
// Search of the battery cameras: every address is asked, without a password,
// on the UDP port of the Reolink app.
//
// A battery camera on its own (an Argus, the Solar Floodlight Cam...) opens no
// TCP port at all, 9000 included: its Wi-Fi chip only answers the Reolink app,
// over UDP, on port 2015. The network sweep would never see it, and the user
// would not know why the camera is missing. The reply comes while the camera
// sleeps, and carries its battery level then.
//
// The protocol is the one reostream (github.com/VoltTech21/reostream) reads: a
// 20-byte header (magic, size, a constant 1, a transaction id, a checksum) and
// an XML body XORed with a keystream derived from the transaction id. The
// camera answers the port written in the XML: asleep from its port 2015, awake
// from any port.
//
// The container sits behind the NAT of its Docker bridge, which only lets back
// the answers coming from the port asked: those of a sleeping camera. An awake
// camera's answer would be dropped. So Gladys listens for the answers on the
// host network (`udp-broadcast` of the manifest `network_discovery`, on
// BATTERY_REPLY_PORT), and the requests ask the cameras to answer there. When
// Gladys refuses (an install older than that declaration), the container
// listens itself, and only sleeping cameras are found.
//
// Nothing here logs into the camera nor asks it for anything else: the search
// only tells where battery cameras are.
// -----------------------------------------------------------------------------

import dgram from 'node:dgram';
import { logger } from '@gladysassistant/integration-sdk';

/** The UDP port where Reolink battery cameras answer the Reolink app. */
export const BATTERY_SEARCH_PORT = 2015;

/**
 * How long the answers are awaited after the first request: a sleeping Solar
 * Floodlight Cam took 3.1 s to answer.
 */
export const BATTERY_SEARCH_TIMEOUT_MS = 6500;

/** When the request is sent again: a sleeping camera's Wi-Fi chip may miss the first one. */
export const BATTERY_SEARCH_REPEAT_MS = 1250;

/** The port where Gladys listens for the answers (declared in the manifest). */
export const BATTERY_REPLY_PORT = 42015;

/**
 * How long Gladys listens, in seconds: the requests, sent from half a second
 * in, and the answers awaited fit in. The network sweep it runs beside takes
 * about 8 s on one network, so the search makes nothing longer.
 */
export const RELAY_SECONDS = 7;

/** Left to Gladys to open its listening port before the requests go out. */
const RELAY_START_MS = 500;

/** The first four bytes of a search message (little endian). */
const SEARCH_MAGIC = 0x2a87cf3a;

const HEADER_BYTES = 20;

/** The base of the XOR keystream, shifted by the transaction id. */
const CIPHER_TABLE = [
  0x1f2d3c4b, 0x5a6c7f8d, 0x38172e4b, 0x8271635a, 0x863f1a2b, 0xa5c6f7d8, 0x8371e1b4, 0x17f2d3a5,
];

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

/**
 * XOR a body with the keystream of a transaction (the same call decrypts).
 * @param {number} tid - The transaction id.
 * @param {Buffer} body - The bytes.
 * @returns {Buffer} The transformed bytes.
 * @example
 * crypt(1, Buffer.from('<P2P/>'));
 */
function crypt(tid, body) {
  const key = Buffer.alloc(32);
  CIPHER_TABLE.forEach((word, index) => key.writeUInt32LE((word + tid) >>> 0, index * 4));
  return Buffer.from(body.map((byte, index) => byte ^ key[index % 32]));
}

/**
 * The checksum of a body: a reflected CRC-32 starting at 0, with no final XOR.
 * @param {Buffer} body - The encrypted body.
 * @returns {number} The checksum.
 * @example
 * checksum(Buffer.from([1, 2, 3]));
 */
function checksum(body) {
  let crc = 0;
  for (const byte of body) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return crc >>> 0;
}

/**
 * Build the search request.
 * @param {number} tid - The transaction id.
 * @param {number} replyPort - The local port the camera must answer.
 * @returns {Buffer} The datagram.
 * @example
 * buildSearchRequest(1, 40000);
 */
export function buildSearchRequest(tid, replyPort) {
  return buildSearchMessage(
    tid,
    `<P2P>\n<C2D_S>\n<to>\n<port>${replyPort}</port>\n</to>\n</C2D_S>\n</P2P>\n`,
  );
}

/**
 * Build a search message around an XML body.
 * @param {number} tid - The transaction id.
 * @param {string} xml - The body.
 * @returns {Buffer} The datagram.
 * @example
 * buildSearchMessage(1, '<P2P>…</P2P>');
 */
export function buildSearchMessage(tid, xml) {
  const body = crypt(tid, Buffer.from(xml));
  const header = Buffer.alloc(HEADER_BYTES);
  header.writeUInt32LE(SEARCH_MAGIC, 0);
  header.writeUInt32LE(body.length, 4);
  header.writeUInt32LE(1, 8);
  header.writeUInt32LE(tid, 12);
  header.writeUInt32LE(checksum(body), 16);
  return Buffer.concat([header, body]);
}

/**
 * Read the XML body of a search message.
 * @param {Buffer} message - The datagram.
 * @returns {string|null} The decrypted XML, or null when it is not a search message.
 * @example
 * readSearchMessage(buildSearchRequest(1, 40000)); // '<P2P>…'
 */
export function readSearchMessage(message) {
  if (message.length < HEADER_BYTES || message.readUInt32LE(0) !== SEARCH_MAGIC) {
    return null;
  }
  const size = message.readUInt32LE(4);
  if (size > message.length - HEADER_BYTES) {
    return null;
  }
  const tid = message.readUInt32LE(12);
  return crypt(tid, message.subarray(HEADER_BYTES, HEADER_BYTES + size)).toString('utf8');
}

/**
 * Read a camera's answer to the search.
 * @param {Buffer} message - The datagram.
 * @returns {{ battery: number|null, uid: string|null }|null} The battery
 * level (null while the camera is awake: it only gives it asleep) and the UID,
 * or null when it is not an answer.
 * @example
 * readSearchReply(datagram); // { battery: 97, uid: '9527…' }
 */
export function readSearchReply(message) {
  const xml = readSearchMessage(message);
  if (xml === null || !xml.includes('<D2C_S_R>')) {
    return null;
  }
  const level = /<bat>[\s\S]*?<pct>(\d+)<\/pct>/.exec(xml);
  const uid = /<uid>([^<]+)<\/uid>/.exec(xml);
  return { battery: level ? Number(level[1]) : null, uid: uid ? uid[1] : null };
}

/** Sort found cameras by address, numerically. */
const byNumber = (x, y) => x.ip.localeCompare(y.ip, undefined, { numeric: true });

/**
 * Ask addresses whether a Reolink battery camera is there.
 * @param {string[]} addresses - The addresses to ask.
 * @param {object} [options] - Options.
 * @param {object} [options.gladys] - The SDK instance, for Gladys to listen
 * for the answers; left out, the search listens itself.
 * @param {number} [options.timeoutMs] - How long the answers are awaited.
 * @param {number} [options.repeatMs] - When the request is sent again.
 * @param {number} [options.port] - The port asked (a test seam).
 * @param {number} [options.replyPort] - Where Gladys listens (a test seam).
 * @param {number} [options.relaySeconds] - How long Gladys listens.
 * @returns {Promise<{ ip: string, battery: number|null, uid: string|null }[]>}
 * One entry per address that answered, in numeric order.
 * @example
 * await searchBatteryCameras(['192.168.1.42'], { gladys }); // [{ ip: '192.168.1.42', battery: 97, uid: '9527…' }]
 */
export async function searchBatteryCameras(
  addresses,
  {
    gladys = null,
    timeoutMs = BATTERY_SEARCH_TIMEOUT_MS,
    repeatMs = BATTERY_SEARCH_REPEAT_MS,
    port = BATTERY_SEARCH_PORT,
    replyPort = BATTERY_REPLY_PORT,
    relaySeconds = RELAY_SECONDS,
  } = {},
) {
  if (addresses.length === 0) {
    return [];
  }
  if (gladys) {
    const relay = gladys
      .scanNetwork('udp-broadcast', { timeoutSeconds: relaySeconds })
      .then((replies) => ({ replies: replies || [] }))
      .catch((error) => ({ error }));
    // A refusal comes at once; a listening Gladys only answers at the end.
    const early = await Promise.race([
      relay,
      new Promise((resolve) => {
        setTimeout(() => resolve(null), RELAY_START_MS);
      }),
    ]);
    if (!early || !early.error) {
      await askAddresses(addresses, { timeoutMs, repeatMs, port, replyPort });
      const { replies, error } = await relay;
      if (!error) {
        const found = readRelayedReplies(replies, addresses);
        // Said at every search: when a camera is missing, this tells whether
        // its answer never reached Gladys or was not one.
        const sources = [...new Set(replies.map((reply) => reply.source_ip))];
        logger.info(
          `Battery camera search: Gladys heard ${replies.length} message(s) on UDP ${replyPort}` +
            `${sources.length > 0 ? ` from ${sources.join(', ')}` : ''}, ${found.length} battery camera(s)`,
        );
        return found;
      }
    }
    const { error } = await relay;
    logger.info(
      `Battery camera search: Gladys did not listen on UDP ${replyPort} (${error.message}), the integration listens itself: only sleeping cameras can answer`,
    );
  }
  const found = await askAddresses(addresses, { timeoutMs, repeatMs, port });
  logger.info(`Battery camera search: ${found.length} battery camera(s) answered the integration`);
  return found;
}

/**
 * The cameras among the answers Gladys heard.
 * @param {{ source_ip: string, payload_base64: string }[]} replies - What Gladys heard.
 * @param {string[]} addresses - The addresses asked.
 * @returns {{ ip: string, battery: number|null, uid: string|null }[]} The cameras, in numeric order.
 * @example
 * readRelayedReplies([{ source_ip: '192.168.1.42', payload_base64: '…' }], ['192.168.1.42']);
 */
function readRelayedReplies(replies, addresses) {
  const asked = new Set(addresses);
  const found = new Map();
  for (const { source_ip: ip, payload_base64: payload } of replies) {
    if (!asked.has(ip) || found.has(ip) || typeof payload !== 'string') {
      continue;
    }
    const reply = readSearchReply(Buffer.from(payload, 'base64'));
    if (reply) {
      found.set(ip, { ip, ...reply });
    }
  }
  return [...found.values()].sort(byNumber);
}

/**
 * Send the search request to each address, twice, and collect the answers that
 * reach this socket.
 * @param {string[]} addresses - The addresses to ask.
 * @param {object} options - Options.
 * @param {number} options.timeoutMs - How long the answers are awaited.
 * @param {number} options.repeatMs - When the request is sent again.
 * @param {number} options.port - The port asked.
 * @param {number} [options.replyPort] - The port the cameras must answer;
 * left out, this socket's own.
 * @returns {Promise<{ ip: string, battery: number|null, uid: string|null }[]>} The cameras heard.
 * @example
 * await askAddresses(['192.168.1.42'], { timeoutMs: 6500, repeatMs: 1250, port: 2015 });
 */
function askAddresses(addresses, { timeoutMs, repeatMs, port, replyPort }) {
  const asked = new Set(addresses);
  const found = new Map();
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    const timers = [];
    let finished = false;
    const finish = () => {
      if (finished) {
        return;
      }
      finished = true;
      timers.forEach(clearTimeout);
      socket.close();
      resolve([...found.values()].sort(byNumber));
    };
    // A socket error (no network at all) only means nothing was found.
    socket.on('error', finish);
    socket.on('message', (message, from) => {
      if (!asked.has(from.address) || found.has(from.address)) {
        return;
      }
      const reply = readSearchReply(message);
      if (reply) {
        found.set(from.address, { ip: from.address, ...reply });
      }
    });
    socket.bind(0, () => {
      const tid = Math.floor(Math.random() * 0xffffffff) >>> 0;
      const request = buildSearchRequest(tid, replyPort || socket.address().port);
      // Sent twice: a sleeping camera's Wi-Fi chip may miss the first one.
      const send = () =>
        asked.forEach((ip) => {
          if (!found.has(ip)) {
            socket.send(request, port, ip, () => {});
          }
        });
      send();
      timers.push(setTimeout(send, repeatMs));
      timers.push(setTimeout(finish, timeoutMs));
    });
  });
}
