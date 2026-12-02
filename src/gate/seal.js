// Seals a demo-only build off from every backend. Imported first in src/main.js, so it runs before any
// other module. Two layers: the browser's own Content-Security-Policy (production builds), and replaced
// network constructors, so even code that still asks for the live service gets an error instead of a socket.
// Pages, scripts, styles and images are not affected: they are not loaded through these APIs.
import { DEMO_ONLY } from './demoOnly.js';

const BLOCKED_MESSAGE = 'Midnight demo build: network access is disabled.';
const BLOCKED_ERROR_NAME = 'SecurityError';
// Blocks fetch, XHR, WebSocket, EventSource and beacons at the browser level
const CONTENT_SECURITY_POLICY = "connect-src 'none'";
// The dev server's own hot-reload socket, the one connection a sealed dev session keeps
const DEV_SOCKET_PROTOCOLS = ['vite-hmr', 'vite-ping'];
const SEALED_CONSTRUCTORS = ['EventSource', 'WebTransport'];
const PEER_CONSTRUCTORS = ['RTCPeerConnection', 'webkitRTCPeerConnection'];

const blocked = () => new DOMException(BLOCKED_MESSAGE, BLOCKED_ERROR_NAME);

/** Swaps a global constructor for one that keeps its statics (WebSocket.OPEN) but decides how it constructs. */
function guard(/** @type {string} */ name, /** @type {(target: any, args: any[]) => object} */ construct) {
  const native = /** @type {any} */ (globalThis)[name];
  if (typeof native !== 'function') return;
  /** @type {any} */ (globalThis)[name] = new Proxy(native, { construct });
}

function seal() {
  if (import.meta.env.PROD) {
    const policy = document.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = CONTENT_SECURITY_POLICY;
    document.head.append(policy);
  }

  guard('WebSocket', (target, args) => {
    if (import.meta.env.DEV && DEV_SOCKET_PROTOCOLS.includes(args[1])) return new target(...args);
    throw blocked();
  });
  for (const name of SEALED_CONSTRUCTORS) {
    guard(name, () => {
      throw blocked();
    });
  }
  // Demo calls stay on this device: without ICE servers a peer connection never asks a STUN or TURN host
  for (const name of PEER_CONSTRUCTORS) guard(name, (target, [config]) => new target({ ...config, iceServers: [] }));

  globalThis.fetch = () => Promise.reject(blocked());
  XMLHttpRequest.prototype.open = () => {
    throw blocked();
  };
  if (navigator.sendBeacon) navigator.sendBeacon = () => false;
}

if (DEMO_ONLY) seal();
