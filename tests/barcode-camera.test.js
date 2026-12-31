'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const scannerStart = html.indexOf('  var barcodeScanner =');
const scannerEnd = html.indexOf('\n  function packagedLookupHtml()', scannerStart);
assert.ok(scannerStart >= 0 && scannerEnd > scannerStart, 'camera scanner implementation exists in index.html');
const scannerSource = html.slice(scannerStart, scannerEnd);

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function tick() { return new Promise(resolve => setImmediate(resolve)); }
async function settle() { await tick(); await tick(); }

function makeHarness(options = {}) {
  const tracks = [{ stops: 0, stop() { this.stops++; } }];
  const stream = { getTracks: () => tracks };
  const cameraCalls = [];
  const frameCallbacks = new Map();
  const cancelledFrames = [];
  let nextFrameId = 0;
  const searchCalls = [];
  let saved = 0;
  const panel = { hidden: true };
  const status = { textContent: '' };
  const queryBox = { value: '' };
  const video = {
    isConnected: true, readyState: 4, muted: false, srcObject: null, paused: false,
    play() { return Promise.resolve(); },
    pause() { this.paused = true; }
  };
  const document = {
    hidden: false,
    getElementById(id) {
      return ({
        'packaged-barcode-scanner': panel,
        'packaged-barcode-status': status,
        'packaged-barcode-video': video,
        'packaged-search-query': queryBox
      })[id] || null;
    }
  };
  const detector = {
    detectCalls: 0,
    results: options.results || [{ rawValue: '5000159484695' }],
    detect() { this.detectCalls++; return Promise.resolve(this.results); }
  };
  function BarcodeDetectorMock(config) {
    this.config = config;
    return detector;
  }
  BarcodeDetectorMock.getSupportedFormats = () => options.formats || ['ean_13', 'ean_8', 'upc_a', 'code_128'];
  const getUserMedia = options.getUserMedia || (() => Promise.resolve(stream));
  const context = vm.createContext({
    window: { BarcodeDetector: options.unsupported ? undefined : BarcodeDetectorMock },
    navigator: { onLine: true, mediaDevices: { getUserMedia(constraints) { cameraCalls.push(constraints); return getUserMedia(constraints, stream); } } },
    document,
    tab: 'fuel',
    packagedLookup: { query: '', status: '', items: [] },
    updatePackagedLookupDom() {},
    requestAnimationFrame(callback) { const id = ++nextFrameId; frameCallbacks.set(id, callback); return id; },
    cancelAnimationFrame(id) { cancelledFrames.push(id); frameCallbacks.delete(id); },
    searchPackaged() { searchCalls.push(context.packagedLookup.query); },
    save() { saved++; },
    logEntry() { saved++; }
  });
  vm.runInContext(scannerSource + '\nthis.startBarcodeScanner = startBarcodeScanner; this.stopBarcodeScanner = stopBarcodeScanner; this.packagedLookup = packagedLookup; this.barcodeScanner = barcodeScanner;', context);
  return {
    context, tracks, stream, cameraCalls, frameCallbacks, cancelledFrames, searchCalls, get saved() { return saved; },
    panel, status, queryBox, video, detector, document,
    runFrame() {
      const next = frameCallbacks.entries().next();
      assert.equal(next.done, false, 'a scan frame is scheduled');
      const [id, callback] = next.value;
      frameCallbacks.delete(id);
      callback();
    }
  };
}

test('camera permission is requested only when the explicit scan action starts', () => {
  const h = makeHarness();
  assert.equal(h.cameraCalls.length, 0, 'loading the scanner code never prompts for camera access');
  h.context.startBarcodeScanner();
  assert.equal(h.cameraCalls.length, 1, 'the explicit start action requests camera access');
  assert.deepEqual(JSON.parse(JSON.stringify(h.cameraCalls[0])), {
    audio: false, video: { facingMode: { ideal: 'environment' } }
  });
  assert.equal(h.panel.hidden, false);
  assert.match(h.status.textContent, /only on this device/i);
  assert.match(html, /if \(t\.closest\("#packaged-barcode-scan"\)\) \{ startBarcodeScanner\(\); return; \}/, 'the UI starts scanning only from its scan button');
  assert.match(html, /id="packaged-barcode-scan"[^>]*>Scan barcode/);
});

test('a detected product barcode stops the camera and performs the exact lookup without logging', async () => {
  const h = makeHarness({ results: [{ rawValue: '5000159484695' }] });
  h.context.startBarcodeScanner();
  await settle();
  assert.equal(h.video.srcObject, h.stream);
  h.runFrame();
  await settle();

  assert.equal(h.detector.detectCalls, 1);
  assert.equal(h.tracks[0].stops, 1, 'camera track is stopped on success');
  assert.equal(h.video.srcObject, null);
  assert.equal(h.video.paused, true);
  assert.equal(h.panel.hidden, true);
  assert.equal(h.queryBox.value, '5000159484695');
  assert.equal(h.context.packagedLookup.query, '5000159484695');
  assert.deepEqual(h.searchCalls, ['5000159484695'], 'the detected digits go through the existing exact-code lookup');
  assert.equal(h.saved, 0, 'detection and lookup do not save or log a food entry');
});

test('unsupported browser keeps manual product-name or barcode entry available without requesting camera', () => {
  const h = makeHarness({ unsupported: true });
  h.context.startBarcodeScanner();
  assert.equal(h.cameraCalls.length, 0);
  assert.equal(h.panel.hidden, true);
  assert.match(h.context.packagedLookup.status, /not supported.*manually/i);
  assert.match(html, /placeholder="product name or barcode digits"/);
});

test('cancel stops the active camera, hides the preview, and invalidates later detections', async () => {
  const pendingDetection = deferred();
  const h = makeHarness();
  h.detector.detect = () => { h.detector.detectCalls++; return pendingDetection.promise; };
  h.context.startBarcodeScanner();
  await settle();
  h.runFrame();
  await tick();
  assert.equal(h.detector.detectCalls, 1);

  h.context.stopBarcodeScanner('Camera scan cancelled. Enter the barcode digits manually.');
  assert.equal(h.tracks[0].stops, 1);
  assert.equal(h.panel.hidden, true);
  assert.equal(h.video.srcObject, null);
  pendingDetection.resolve([{ rawValue: '5000159484695' }]);
  await settle();
  assert.deepEqual(h.searchCalls, [], 'a stale detector result after cancel cannot start a lookup');
  assert.equal(h.saved, 0);
});

test('a permission promise resolving after cancellation immediately stops its late stream', async () => {
  const permission = deferred();
  const h = makeHarness({ getUserMedia: () => permission.promise });
  h.context.startBarcodeScanner();
  h.context.stopBarcodeScanner('Camera scan cancelled.');
  permission.resolve(h.stream);
  await settle();
  assert.equal(h.tracks[0].stops, 1, 'late camera permission resolution cannot leak an active track');
  assert.equal(h.video.srcObject, null);
  assert.equal(h.panel.hidden, true);
  assert.deepEqual(h.searchCalls, []);
});

test('a hidden page stops the scanner and its camera track', async () => {
  const h = makeHarness();
  h.context.startBarcodeScanner();
  await settle();
  h.document.hidden = true;
  h.runFrame();
  assert.equal(h.tracks[0].stops, 1);
  assert.equal(h.panel.hidden, true);
  assert.equal(h.video.srcObject, null);
  assert.match(h.context.packagedLookup.status, /hidden or left/i);
  assert.deepEqual(h.searchCalls, []);
  assert.match(html, /document\.addEventListener\("visibilitychange", function \(\) \{ if \(document\.hidden && barcodeScanner\.active\) stopBarcodeScanner\(/, 'the page visibility event also tears down an active scan');
});

test('only 8–14 digit detections are accepted, and camera content is not sent to Home Assistant', () => {
  assert.match(scannerSource, /if \(\/\^\\d\{8,14\}\$\/\.test\(code\)\)/);
  assert.match(scannerSource, /never upload camera frames/i);
  assert.match(html, /Scanning reads supported barcodes locally on this device/);
  assert.match(html, /The query is not saved in this app or sent to Home Assistant/);
  assert.doesNotMatch(scannerSource, /\b(?:save|logEntry|summarySecure|syncCalendar)\s*\(/, 'scan handling itself must not save, log, or sync camera data');
});

test('a late stream from a replaced scan generation cannot replace the newer stream', async () => {
  const firstPermission = deferred();
  const secondPermission = deferred();
  let call = 0;
  const h = makeHarness({ getUserMedia: () => (++call === 1 ? firstPermission.promise : secondPermission.promise) });
  const secondTrack = { stops: 0, stop() { this.stops++; } };
  const secondStream = { getTracks: () => [secondTrack] };

  h.context.startBarcodeScanner();
  h.context.stopBarcodeScanner('cancelled');
  h.context.startBarcodeScanner();
  // Resolve the first permission after the newer scan has begun.
  firstPermission.resolve(h.stream);
  await settle();
  assert.equal(h.tracks[0].stops, 1, 'the stale first stream is stopped immediately');
  assert.equal(h.context.barcodeScanner.active, true, 'the stale permission result does not cancel the newer scan');

  secondPermission.resolve(secondStream);
  await settle();
  assert.equal(h.video.srcObject, secondStream, 'the current generation owns only its own stream');
  h.context.stopBarcodeScanner('done');
  assert.equal(secondTrack.stops, 1, 'cancelling the newer scan stops its own camera track');
});
