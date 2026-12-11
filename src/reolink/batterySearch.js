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
// camera answers the port written in the XML, from its port 2015.
//
// Nothing here logs into the camera nor asks it for anything else: the search
// only tells where battery cameras are.
// -----------------------------------------------------------------------------

import dgram from 'node:dgram';

/** The UDP port where Reolink battery cameras answer the Reolink app. */
export const BATTERY_SEARCH_PORT = 2015;

/** How long the answers are awaited, the request being sent twice. */
export const BATTERY_SEARCH_TIMEOUT_MS = 2500;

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

/**
 * Ask addresses whether a Reolink battery camera is there.
 * @param {string[]} addresses - The addresses to ask.
 * @param {object} [options] - Options.
 * @param {number} [options.timeoutMs] - How long the answers are awaited.
 * @param {number} [options.port] - The port asked (a test seam).
 * @returns {Promise<{ ip: string, battery: number|null, uid: string|null }[]>}
 * One entry per address that answered, in numeric order.
 * @example
 * await searchBatteryCameras(['192.168.1.42']); // [{ ip: '192.168.1.42', battery: 97, uid: '9527…' }]
 */
export function searchBatteryCameras(
  addresses,
  { timeoutMs = BATTERY_SEARCH_TIMEOUT_MS, port = BATTERY_SEARCH_PORT } = {},
) {
  const asked = new Set(addresses);
  const found = new Map();
  return new Promise((resolve) => {
    if (asked.size === 0) {
      resolve([]);
      return;
    }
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
      const byNumber = (x, y) => x.ip.localeCompare(y.ip, undefined, { numeric: true });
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
      const request = buildSearchRequest(tid, socket.address().port);
      // Sent twice: a sleeping camera's Wi-Fi chip may miss the first one.
      const send = () =>
        asked.forEach((ip) => {
          if (!found.has(ip)) {
            socket.send(request, port, ip, () => {});
          }
        });
      send();
      timers.push(setTimeout(send, timeoutMs / 2));
      timers.push(setTimeout(finish, timeoutMs));
    });
  });
}
