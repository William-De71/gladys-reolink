// -----------------------------------------------------------------------------
// index.js end to end, against the fake Gladys of the SDK.
//
// index.js builds its own `GladysIntegration` and connects on import, so the
// SDK module is mocked to hand it the fake instead, and the two modules that
// reach a camera (the session pool and the snapshot) are mocked to answer a
// scripted camera. Nothing touches the network.
//
// Needs `--experimental-test-module-mocks` (see the `test` script).
// -----------------------------------------------------------------------------

import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

import * as sdk from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';

import { buildDevice } from '../src/devices.js';
import { fakeGladys, fakeApi } from './helpers/fakeGladys.js';
import { SAMPLE_CAMERAS } from './helpers/samples.js';
import { MESSAGES, apiOff, passwordNeeded, joinMessages } from '../src/messages.js';

const IMAGE = 'image/jpg;base64,/9j/AAAA';

// A wired camera with a spotlight and infrared LEDs, without ONVIF so that no
// event stream is opened.
const camera = { ...SAMPLE_CAMERAS.wiredPtz, onvifPort: 0 };
const device = buildDevice(fakeGladys(), camera);
const featureId = (suffix) => `${device.external_id}:${suffix}`;

const api = fakeApi({
  GetWhiteLed: { WhiteLed: { state: 1, mode: 1 } },
  GetIrLights: { IrLights: { state: 'Auto' } },
  GetMdState: { state: 0 },
  GetAiState: {},
  SetWhiteLed: { rspCode: 200 },
  SetIrLights: { rspCode: 200 },
});

const gladys = createFakeGladys({
  selector: 'ext-dev-reolink',
  config: { username: 'admin', password: 'secret' },
});

const { default: _default, ...namedExports } = sdk;
mock.module('@gladysassistant/integration-sdk', {
  namedExports: {
    ...namedExports,
    GladysIntegration: function GladysIntegration() {
      return gladys;
    },
  },
});
mock.module('../src/reolink/sessions.js', {
  namedExports: {
    SessionPool: class {
      for() {
        return { api, camera: { name: camera.name, channel: 0 } };
      }
      drop() {}
      reset() {}
    },
  },
});
// The network sweep would ask real addresses: it answers what a test sets in
// `sweep.result`, and counts its runs.
const sweep = { runs: 0, running: 0, mostAtOnce: 0, result: { api: [], apiOff: [] } };
mock.module('../src/reolink/sweep.js', {
  namedExports: {
    sweepLocalNetwork: async () => {
      sweep.runs += 1;
      sweep.running += 1;
      sweep.mostAtOnce = Math.max(sweep.mostAtOnce, sweep.running);
      await sleep(20);
      sweep.running -= 1;
      return sweep.result;
    },
  },
});
mock.module('../src/reolink/snapshot.js', {
  namedExports: { captureImage: async () => IMAGE },
});

await import('../index.js');
// index.js connects on its own: wait for its `connected` handler to settle.
for (let i = 0; i < 100 && gladys.fake.connectionStatuses.length === 0; i += 1) {
  await sleep(10);
}

after(() => gladys.fake.shutdown());

/** The states published for one feature, in order. */
const statesOf = (suffix) =>
  gladys.fake.states
    .filter((state) => state.device_feature_external_id === featureId(suffix))
    .map((state) => state.state);

test('a camera just created gets its actuators, detections and image at once', async () => {
  await gladys.fake.deviceCreated(device);

  assert.deepEqual(statesOf('floodlight'), [1]);
  assert.deepEqual(statesOf('ir-lights'), [1]);
  // The first round initialises the sensors to "quiet".
  assert.deepEqual(statesOf('motion'), [0]);
  assert.deepEqual(
    gladys.fake.cameraImages.map((entry) => entry.device_external_id),
    [device.external_id],
  );
});

test('a poll publishes the actuators only when they change', async () => {
  await gladys.fake.poll(device);
  assert.deepEqual(statesOf('floodlight'), [1]);
});

test('a camera created again is published again, unchanged values included', async () => {
  await gladys.fake.deviceDeleted(device);
  await gladys.fake.deviceCreated(device);
  assert.deepEqual(statesOf('floodlight'), [1, 1]);
  assert.deepEqual(statesOf('motion'), [0, 0]);
});

test('switching the spotlight reports its new state without waiting for a poll', async () => {
  const spotlight = device.features.find((feature) => feature.external_id.endsWith(':floodlight'));
  const ack = await gladys.fake.setValue(device, spotlight, 0);
  assert.equal(ack.success, true, ack.error);
  assert.equal(gladys.fake.lastState(featureId('floodlight')), 0);
});

test('switching the infrared LEDs reports their new state too', async () => {
  const infrared = device.features.find((feature) => feature.external_id.endsWith(':ir-lights'));
  const ack = await gladys.fake.setValue(device, infrared, 0);
  assert.equal(ack.success, true, ack.error);
  assert.equal(gladys.fake.lastState(featureId('ir-lights')), 0);
});

// A message returned by an action shows in green under its button, a thrown one
// in red: the failures are thrown, with their four languages.
test('refreshing the images reports in green when every camera was captured', async () => {
  const ack = await gladys.fake.action('refresh_images');
  assert.equal(ack.success, true, ack.error);
  assert.equal(ack.data.message.fr, '1 image(s) rafraîchie(s).');
});

test('a scene takes a fresh image of the camera it names', async () => {
  const before = gladys.fake.cameraImages.length;
  const ack = await gladys.fake.sceneAction('take_fresh_image', { camera: device.external_id });
  assert.equal(ack.success, true, ack.error);
  assert.deepEqual(
    gladys.fake.cameraImages.slice(before).map((entry) => entry.device_external_id),
    [device.external_id],
  );
});

test('a scene naming a camera no longer in Gladys fails, with nothing captured', async () => {
  const before = gladys.fake.cameraImages.length;
  const ack = await gladys.fake.sceneAction('take_fresh_image', { camera: 'reolink:gone' });
  assert.equal(ack.success, false);
  assert.match(String(ack.error?.message ?? ack.error), /no longer in Gladys/);
  assert.equal(gladys.fake.cameraImages.length, before);
});

test('a camera whose presets cannot be read turns the preset list red', async () => {
  const send = api.send;
  api.send = async () => {
    throw new Error('REOLINK_TIMEOUT');
  };
  try {
    const ack = await gladys.fake.action('list_presets');
    assert.equal(ack.success, false);
    assert.equal(ack.error.fr, 'Positions enregistrées — Driveway: illisible (REOLINK_TIMEOUT)');
    assert.deepEqual(Object.keys(ack.error), ['en', 'fr', 'de', 'es']);
  } finally {
    api.send = send;
  }
});

test('with no camera created, refreshing the images and listing the presets fail in red', async () => {
  await gladys.fake.deviceDeleted(device);

  const refresh = await gladys.fake.action('refresh_images');
  assert.equal(refresh.success, false);
  assert.deepEqual(refresh.error, MESSAGES.noCameraCreated);

  const presets = await gladys.fake.action('list_presets');
  assert.equal(presets.success, false);
  assert.deepEqual(presets.error, MESSAGES.noPtzCamera);
});

test('a connection test where no camera answers fails in red', async () => {
  const runs = sweep.runs;
  const ack = await gladys.fake.action('test_connection');
  assert.equal(ack.success, false);
  // The network search, off, is suggested.
  assert.deepEqual(ack.error, joinMessages(MESSAGES.testNoAnswer, MESSAGES.sweepHint));
  // Off by default: nothing is swept unless the user turns it on.
  assert.equal(sweep.runs, runs);
});

test('two discoveries asked at once run one after the other', async () => {
  // Gladys refuses a second network scan while one runs: a test clicked right
  // after saving the configuration used to lose its SSDP search that way.
  const saved = gladys.fake.config;
  gladys.fake.config = { ...saved, network_sweep: true };
  sweep.mostAtOnce = 0;
  try {
    const runs = sweep.runs;
    await Promise.all([
      gladys.fake.action('test_connection'),
      gladys.fake.action('test_connection'),
      gladys.fake.scanRequest(),
    ]);
    assert.equal(sweep.runs, runs + 3);
    assert.equal(sweep.mostAtOnce, 1);
  } finally {
    gladys.fake.config = saved;
  }
});

test('with the sweep on, a Reolink found with HTTP and HTTPS off is named in red', async () => {
  const saved = gladys.fake.config;
  gladys.fake.config = { ...saved, network_sweep: true };
  sweep.result = { api: [], apiOff: ['192.168.1.119'] };
  try {
    const runs = sweep.runs;
    const ack = await gladys.fake.action('test_connection');
    assert.equal(sweep.runs, runs + 1);
    assert.equal(ack.success, false);
    assert.deepEqual(ack.error, apiOff(['192.168.1.119']));
  } finally {
    gladys.fake.config = saved;
    sweep.result = { api: [], apiOff: [] };
  }
});

test('without a password, the connection test names the cameras the search found', async () => {
  const saved = gladys.fake.config;
  gladys.fake.config = { network_sweep: true };
  sweep.result = { api: ['192.168.1.119'], apiOff: [] };
  try {
    const ack = await gladys.fake.action('test_connection');
    assert.equal(ack.success, false);
    assert.deepEqual(ack.error, passwordNeeded(['192.168.1.119']));
  } finally {
    gladys.fake.config = saved;
    sweep.result = { api: [], apiOff: [] };
  }
});
