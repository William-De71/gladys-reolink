// -----------------------------------------------------------------------------
// Sweep of the local network: every address of the /24 is asked, without a
// password, whether a Reolink API answers there.
//
// The UDP broadcast of discovery.js only finds the cameras that answer it, and
// the Configuration screen otherwise needs the address typed by hand. A camera
// this integration can use has its HTTP or HTTPS API on (80 or 443), so asking
// every address of the local network for that API finds exactly those cameras,
// and only them.
//
// The container sits on a Docker bridge: its own address says nothing about the
// LAN, and Gladys does not expose its own. The networks come from the addresses
// already known (typed, found by broadcast, of the cameras already created) and
// from an SSDP search that Gladys runs on the host network (manifest
// `network_discovery`): whoever answers it — the router, a TV, a NAS — lives on
// the local network.
//
// NO password is sent: the sweep asks up to 254 addresses per network, and a
// router or another device must never receive the camera credentials. The
// probe is `GetDevInfo` without a token: a Reolink API answers it with its
// usual JSON array, carrying a "please login first" error.
//
// A Reolink whose HTTP and HTTPS are off (the default of recent firmwares)
// still answers the Reolink app on port 9000. The sweep asks that port too,
// again without a password: such a camera cannot be used, but the user is told
// where it is and which switch to turn on, instead of a camera never found.
//
// A battery camera on its own opens no TCP port at all: the same addresses are
// asked on the UDP port where it answers the Reolink app (batterySearch.js),
// so that the user learns it was seen, and why it cannot be added.
//
// Opt-in (`network_sweep`, off by default): hundreds of connections across the
// network look like a port scan to an intrusion detection system.
// -----------------------------------------------------------------------------

import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { logger } from '@gladysassistant/integration-sdk';
import { API_PATH, API_PORTS } from './constants.js';
import { searchBatteryCameras } from './batterySearch.js';

/** How many addresses are asked at once (each on its three ports). */
export const SWEEP_CONCURRENCY = 64;

/** Hard limit of one probe, connection and answer included. */
export const SWEEP_TIMEOUT_MS = 2000;

/** How long Gladys listens for the SSDP neighbours, in seconds. */
export const NEIGHBOUR_SCAN_SECONDS = 3;

/** How many /24 networks are swept at most, the busiest first. */
export const MAX_SUBNETS = 3;

/** A Reolink answer is a short JSON array: anything longer is something else. */
const MAX_PROBE_BODY_BYTES = 64 * 1024;

const PROBE_BODY = JSON.stringify([{ cmd: 'GetDevInfo', action: 0, param: {} }]);

/** The port of the Reolink app (the "Baichuan" protocol), on by default. */
export const APP_PORT = 9000;

/** The first four bytes of every Baichuan message. */
const BAICHUAN_MAGIC = Buffer.from('f0debc0a', 'hex');

/**
 * The header-only request that opens a Baichuan login, as reolink_aio sends it
 * to get the nonce (`_get_nonce`: cmd_id 1, message class 1465, no body). The
 * camera answers with a nonce: no credentials are involved.
 */
const NONCE_REQUEST = Buffer.concat([
  BAICHUAN_MAGIC,
  Buffer.from([1, 0, 0, 0]), // cmd_id 1 (login), little endian
  Buffer.from([0, 0, 0, 0]), // body length: none
  Buffer.from([250, 1, 0, 0]), // channel 250 (the host itself), message id 1
  Buffer.from('12dc1465', 'hex'), // encryption 12dc, message class 1465
]);

/**
 * The private /24 an address belongs to, as its first three numbers.
 *
 * Private ranges only: the sweep sends hundreds of requests, never to the
 * Internet.
 * @param {string} address - An IPv4 address, possibly with a port.
 * @returns {string|null} `192.168.1` for `192.168.1.42`, null otherwise.
 * @example
 * subnetOf('192.168.1.42'); // '192.168.1'
 */
export function subnetOf(address) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::\d+)?$/.exec(
    String(address ?? '').trim(),
  );
  if (!match) {
    return null;
  }
  const [a, b, c, d] = match.slice(1).map(Number);
  if ([a, b, c, d].some((part) => part > 255)) {
    return null;
  }
  const isPrivate = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  return isPrivate ? `${a}.${b}.${c}` : null;
}

/**
 * The private /24 networks of a list of addresses, the one holding the most
 * distinct addresses first.
 * @param {string[]} addresses - IPv4 addresses; host names are ignored.
 * @returns {string[]} The networks, e.g. `['192.168.1']`.
 * @example
 * subnetsOf(['192.168.1.1', '192.168.1.20', '10.0.0.4']); // ['192.168.1', '10.0.0']
 */
export function subnetsOf(addresses) {
  const counts = new Map();
  for (const address of new Set(addresses)) {
    const subnet = subnetOf(address);
    if (subnet) {
      counts.set(subnet, (counts.get(subnet) ?? 0) + 1);
    }
  }
  return [...counts].sort((x, y) => y[1] - x[1]).map(([subnet]) => subnet);
}

/** The neighbours found by the last SSDP search that got answers. */
let lastNeighbours = [];

/**
 * Forget the neighbours of the previous searches (tests).
 * @returns {void}
 * @example
 * resetNeighbours();
 */
export function resetNeighbours() {
  lastNeighbours = [];
}

/**
 * The addresses of the devices answering an SSDP search run by Gladys.
 *
 * Failures are swallowed: a core that refuses the scan (an install older than
 * the `ssdp` declaration of the manifest) or a scan running already leaves the
 * neighbours of the last search that got answers, then the networks of the
 * known addresses.
 * @param {object} gladys - The SDK instance.
 * @returns {Promise<string[]>} The source addresses.
 * @example
 * const neighbours = await neighbourAddresses(gladys);
 */
export async function neighbourAddresses(gladys) {
  try {
    const replies = await gladys.scanNetwork('ssdp', { timeoutSeconds: NEIGHBOUR_SCAN_SECONDS });
    const addresses = (replies || []).map((reply) => reply.source_ip).filter(Boolean);
    if (addresses.length > 0) {
      lastNeighbours = addresses;
    }
    return addresses.length > 0 ? addresses : lastNeighbours;
  } catch (e) {
    if (e.status === 403) {
      logger.warn(
        'Gladys refused the SSDP search used to find the local network: reinstall the integration to pick up the new manifest.',
      );
    } else {
      logger.debug(`The SSDP search for the local network failed: ${e.message}`);
    }
    return lastNeighbours;
  }
}

/**
 * Whether a body is what a Reolink API answers: a JSON array whose first entry
 * carries a `code` or an `error`.
 * @param {Buffer|string} body - The raw body.
 * @returns {boolean} True for a Reolink API answer.
 * @example
 * looksLikeReolinkAnswer('[{"cmd":"GetDevInfo","code":1,"error":{"rspCode":-6}}]'); // true
 */
export function looksLikeReolinkAnswer(body) {
  let answer;
  try {
    answer = JSON.parse(body.toString('utf-8'));
  } catch {
    return false;
  }
  const first = Array.isArray(answer) ? answer[0] : null;
  return Boolean(first) && typeof first === 'object' && ('code' in first || 'error' in first);
}

/**
 * POST the probe to one endpoint, with a hard limit on time and size.
 *
 * Not `httpRequest` of api.js: its pooled keep-alive agents would keep a socket
 * open to every device of the network that answered, and its timeout only
 * covers inactivity, so a device streaming an endless body would hold the
 * sweep forever.
 * @param {URL} url - The API URL of the endpoint.
 * @param {number} timeoutMs - Hard limit of the whole exchange.
 * @returns {Promise<{ status: number, body: Buffer }>} The answer.
 * @example
 * await postProbe(new URL('http://192.168.1.42:80/cgi-bin/api.cgi?cmd=GetDevInfo'), 2000);
 */
export function postProbe(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const secure = url.protocol === 'https:';
    const request = (secure ? https : http).request(url, {
      method: 'POST',
      // No pooling, and the self-signed certificate of the cameras accepted:
      // nothing secret is sent.
      agent: false,
      rejectUnauthorized: false,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(PROBE_BODY),
        Connection: 'close',
      },
    });
    const timer = setTimeout(() => request.destroy(new Error('REOLINK_TIMEOUT')), timeoutMs);
    request.on('response', (response) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_PROBE_BODY_BYTES) {
          request.destroy(new Error('REOLINK_ANSWER_TOO_LARGE'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        clearTimeout(timer);
        resolve({ status: response.statusCode || 0, body: Buffer.concat(chunks) });
      });
      // A connection cut mid-answer ends with `close` and no `end`: without
      // this the probe, and the whole sweep with it, would never settle.
      response.on('close', () => {
        clearTimeout(timer);
        if (!response.complete) {
          reject(new Error('REOLINK_ANSWER_CUT'));
        }
      });
      response.on('error', () => {});
    });
    request.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    request.end(PROBE_BODY);
  });
}

/**
 * Whether a device answers the Reolink app protocol on port 9000.
 *
 * Sends the nonce request and compares the first four bytes of the answer with
 * the Baichuan magic: any other service on that port (a web interface, PHP-FPM)
 * answers something else, or nothing.
 * @param {string} ip - The address.
 * @param {number} timeoutMs - Hard limit of the whole exchange.
 * @param {number} [port] - The port, for the tests.
 * @returns {Promise<boolean>} True when the answer starts with the magic.
 * @example
 * await appPortProbe('192.168.1.42', 2000);
 */
export function appPortProbe(ip, timeoutMs, port = APP_PORT) {
  return new Promise((resolve) => {
    let received = Buffer.alloc(0);
    const socket = net.connect({ host: ip, port });
    const timer = setTimeout(() => socket.destroy(), timeoutMs);
    socket.on('connect', () => socket.write(NONCE_REQUEST));
    socket.on('data', (chunk) => {
      received = Buffer.concat([received, chunk]);
      if (received.length >= BAICHUAN_MAGIC.length) {
        socket.destroy();
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      clearTimeout(timer);
      resolve(received.subarray(0, BAICHUAN_MAGIC.length).equals(BAICHUAN_MAGIC));
    });
  });
}

/**
 * What answers on one address: a Reolink API on 80 or 443, or only the
 * Reolink app on 9000. The three ports are asked at once.
 * @param {string} ip - The address.
 * @param {object} [options] - Test seams.
 * @param {Function} [options.post] - `(url, timeoutMs) => { status, body }`.
 * @param {Function} [options.appProbe] - `(ip, timeoutMs) => Promise<boolean>`.
 * @param {number} [options.timeoutMs] - Limit of each probe.
 * @returns {Promise<'api'|'app'|null>} `api` when the API answers (the camera
 * can be used), `app` when only the app port does (HTTP and HTTPS are off),
 * null when nothing Reolink answers.
 * @example
 * await probeAddress('192.168.1.42'); // 'api'
 */
export async function probeAddress(
  ip,
  { post = postProbe, appProbe = appPortProbe, timeoutMs = SWEEP_TIMEOUT_MS } = {},
) {
  const askApi = Promise.all(
    API_PORTS.map(async (endpoint) => {
      const url = new URL(
        API_PATH,
        `${endpoint.https ? 'https' : 'http'}://${ip}:${endpoint.port}`,
      );
      url.searchParams.set('cmd', 'GetDevInfo');
      try {
        const response = await post(url, timeoutMs);
        return (
          response.status >= 200 && response.status < 300 && looksLikeReolinkAnswer(response.body)
        );
      } catch {
        return false;
      }
    }),
  );
  const [apiAnswers, appAnswered] = await Promise.all([
    askApi,
    appProbe(ip, timeoutMs).catch(() => false),
  ]);
  if (apiAnswers.some(Boolean)) {
    return 'api';
  }
  return appAnswered ? 'app' : null;
}

/**
 * Every host address of some /24 networks.
 * @param {string[]} subnets - The networks, e.g. `['192.168.1']`.
 * @returns {string[]} Their addresses, `.1` to `.254`.
 * @example
 * addressesOf(['192.168.1']); // ['192.168.1.1', …, '192.168.1.254']
 */
function addressesOf(subnets) {
  return subnets.flatMap((subnet) =>
    Array.from({ length: 254 }, (_, index) => `${subnet}.${index + 1}`),
  );
}

/**
 * Ask every address of some /24 networks.
 * @param {string[]} subnets - The networks, e.g. `['192.168.1']`.
 * @param {Function} probe - `(ip) => Promise<'api'|'app'|null>` (see `probeAddress`).
 * @returns {Promise<{ api: string[], apiOff: string[] }>} The addresses where a
 * Reolink API answered, and those where only the Reolink app port did, each in
 * numeric order.
 * @example
 * await sweepSubnets(['192.168.1'], probeAddress);
 */
export async function sweepSubnets(subnets, probe) {
  const addresses = addressesOf(subnets);
  const api = [];
  const apiOff = [];
  let next = 0;
  async function worker() {
    while (next < addresses.length) {
      const ip = addresses[next];
      next += 1;
      const answer = await probe(ip);
      if (answer === 'api') {
        api.push(ip);
      } else if (answer === 'app') {
        apiOff.push(ip);
      }
    }
  }
  await Promise.all(Array.from({ length: SWEEP_CONCURRENCY }, worker));
  const byNumber = (x, y) => x.localeCompare(y, undefined, { numeric: true });
  return { api: api.sort(byNumber), apiOff: apiOff.sort(byNumber) };
}

/**
 * Find the Reolink devices of the local network.
 *
 * Logs how long it took at every run, whether discovery or the connection test
 * called it.
 * @param {object} gladys - The SDK instance, for the SSDP search.
 * @param {string[]} knownAddresses - Addresses already known, whose networks are swept too.
 * @param {object} [options] - Test seams.
 * @param {Function} [options.probe] - `(ip) => Promise<'api'|'app'|null>`.
 * @param {Function} [options.search] - `(addresses, { gladys }) => Promise<{ ip, battery }[]>`
 * (see `searchBatteryCameras`).
 * @returns {Promise<{ api: string[], apiOff: string[], battery: object[] }>} The
 * addresses where a Reolink API answered, those of the Reolink devices with
 * HTTP and HTTPS off, and the battery cameras that answer neither (`{ ip, battery }`).
 * @example
 * const { api, apiOff, battery } = await sweepLocalNetwork(gladys, ['192.168.1.42']);
 */
export async function sweepLocalNetwork(
  gladys,
  knownAddresses,
  { probe = probeAddress, search = searchBatteryCameras } = {},
) {
  const neighbours = await neighbourAddresses(gladys);
  const subnets = subnetsOf([...knownAddresses, ...neighbours]).slice(0, MAX_SUBNETS);
  if (subnets.length === 0) {
    logger.info('Network sweep skipped: the local network could not be worked out');
    return { api: [], apiOff: [], battery: [] };
  }
  const started = Date.now();
  const [tcp, answered] = await Promise.all([
    sweepSubnets(subnets, probe),
    search(addressesOf(subnets), { gladys }).catch(() => []),
  ]);
  // A camera reachable over TCP is handled as such, whatever it answers on UDP.
  const reachable = new Set([...tcp.api, ...tcp.apiOff]);
  const found = { ...tcp, battery: answered.filter((entry) => !reachable.has(entry.ip)) };
  const networks = subnets.map((subnet) => `${subnet}.x`).join(', ');
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const results = [];
  if (found.api.length > 0) {
    results.push(`Reolink API found on ${found.api.join(', ')}`);
  }
  if (found.apiOff.length > 0) {
    results.push(`Reolink with HTTP and HTTPS off on ${found.apiOff.join(', ')}`);
  }
  if (found.battery.length > 0) {
    const cameras = found.battery.map((entry) =>
      entry.battery === null ? entry.ip : `${entry.ip} (battery ${entry.battery}%)`,
    );
    results.push(`Reolink battery camera answering only the Reolink app on ${cameras.join(', ')}`);
  }
  logger.info(
    `Network sweep of ${networks} in ${seconds}s: ${results.join('; ') || 'no Reolink found'}`,
  );
  return found;
}
