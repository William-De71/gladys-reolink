import { test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import {
  buildSearchMessage,
  buildSearchRequest,
  readSearchMessage,
  readSearchReply,
  searchBatteryCameras,
} from '../src/reolink/batterySearch.js';

// The answer of the user's Solar Floodlight Cam, asleep, its UID shortened.
const ASLEEP =
  '<P2P><D2C_S_R><bat><low>0</low><pct>97</pct><c>0</c><p>0</p></bat><uid>9527TEST</uid></D2C_S_R></P2P>';
const AWAKE = '<P2P><D2C_S_R><uid>9527TEST</uid></D2C_S_R></P2P>';

test('the search request carries the port to answer, readable back', () => {
  const xml = readSearchMessage(buildSearchRequest(0x12345678, 40123));
  assert.match(xml, /<C2D_S>/);
  assert.match(xml, /<port>40123<\/port>/);
});

test('the body is encrypted, not sent in clear', () => {
  const request = buildSearchRequest(7, 40123);
  assert.equal(request.includes(Buffer.from('C2D_S')), false);
});

test('an answer gives the battery level while asleep, none while awake', () => {
  assert.deepEqual(readSearchReply(buildSearchMessage(3, ASLEEP)), {
    battery: 97,
    uid: '9527TEST',
  });
  assert.deepEqual(readSearchReply(buildSearchMessage(3, AWAKE)), {
    battery: null,
    uid: '9527TEST',
  });
});

test('anything but an answer is ignored', () => {
  assert.equal(readSearchReply(buildSearchRequest(3, 40123)), null);
  assert.equal(readSearchReply(Buffer.from('not a Reolink answer at all')), null);
  const truncated = buildSearchMessage(3, ASLEEP).subarray(0, 40);
  assert.equal(readSearchReply(truncated), null);
});

test('no address, no search', async () => {
  assert.deepEqual(await searchBatteryCameras([]), []);
});

test('a camera answering on the port written in the request is found', async () => {
  // A fake camera on the loopback: it answers the port of the XML, like the
  // real one, and only on the second request, like a sleeping Wi-Fi chip.
  const camera = dgram.createSocket('udp4');
  let requests = 0;
  camera.on('message', (message) => {
    requests += 1;
    if (requests < 2) {
      return;
    }
    const port = Number(/<port>(\d+)<\/port>/.exec(readSearchMessage(message))[1]);
    camera.send(buildSearchMessage(9, ASLEEP), port, '127.0.0.1');
  });
  await new Promise((resolve) => camera.bind(0, '127.0.0.1', resolve));
  try {
    const found = await searchBatteryCameras(['127.0.0.1'], {
      port: camera.address().port,
      timeoutMs: 400,
      repeatMs: 200,
    });
    assert.deepEqual(found, [{ ip: '127.0.0.1', battery: 97, uid: '9527TEST' }]);
    assert.equal(requests, 2);
  } finally {
    camera.close();
  }
});

/**
 * A fake camera on the loopback. Awake, it answers from another socket than
 * the one asked, like the real one; asleep, from the one asked.
 * @param {boolean} awake - Whether it answers from another socket.
 * @returns {Promise<object>} `{ port, requests, close }`.
 */
async function fakeCamera(awake) {
  const camera = dgram.createSocket('udp4');
  const other = dgram.createSocket('udp4');
  const state = { requests: 0 };
  camera.on('message', (message) => {
    state.requests += 1;
    const port = Number(/<port>(\d+)<\/port>/.exec(readSearchMessage(message))[1]);
    const from = awake ? other : camera;
    from.send(buildSearchMessage(9, awake ? AWAKE : ASLEEP), port, '127.0.0.1');
  });
  await new Promise((resolve) => camera.bind(0, '127.0.0.1', resolve));
  await new Promise((resolve) => other.bind(0, '127.0.0.1', resolve));
  return {
    port: camera.address().port,
    state,
    close: () => {
      camera.close();
      other.close();
    },
  };
}

/**
 * A fake Gladys whose passive UDP capture listens on the loopback, like the
 * core's on the host network.
 * @returns {Promise<object>} `{ gladys, replyPort, close }`.
 */
async function fakeGladysListening() {
  const listener = dgram.createSocket('udp4');
  const heard = [];
  listener.on('message', (payload, from) => {
    heard.push({
      source_ip: from.address,
      source_port: from.port,
      payload_base64: payload.toString('base64'),
    });
  });
  await new Promise((resolve) => listener.bind(0, '127.0.0.1', resolve));
  const gladys = {
    scans: [],
    async scanNetwork(type, options) {
      gladys.scans.push({ type, options });
      await new Promise((resolve) => setTimeout(resolve, 900));
      return heard;
    },
  };
  return { gladys, replyPort: listener.address().port, close: () => listener.close() };
}

test('an awake camera, answering from another port, is heard through Gladys', async () => {
  const camera = await fakeCamera(true);
  const core = await fakeGladysListening();
  try {
    const found = await searchBatteryCameras(['127.0.0.1'], {
      gladys: core.gladys,
      port: camera.port,
      replyPort: core.replyPort,
      timeoutMs: 300,
      repeatMs: 150,
    });
    assert.deepEqual(found, [{ ip: '127.0.0.1', battery: null, uid: '9527TEST' }]);
    assert.deepEqual(core.gladys.scans, [
      { type: 'udp-broadcast', options: { timeoutSeconds: 7 } },
    ]);
  } finally {
    camera.close();
    core.close();
  }
});

test('when Gladys refuses to listen, the search listens itself', async () => {
  const camera = await fakeCamera(false);
  const refused = new Error('network_discovery: capture type udp-broadcast is not declared');
  refused.status = 403;
  const gladys = {
    async scanNetwork() {
      throw refused;
    },
  };
  try {
    const found = await searchBatteryCameras(['127.0.0.1'], {
      gladys,
      port: camera.port,
      timeoutMs: 300,
      repeatMs: 150,
    });
    assert.deepEqual(found, [{ ip: '127.0.0.1', battery: 97, uid: '9527TEST' }]);
  } finally {
    camera.close();
  }
});
