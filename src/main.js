// @ts-nocheck
// Must stay first: a demo-only build closes its network access before any other module runs
import './gate/seal.js'
import Gate from './gate/Gate.svelte'
import './app.css'
import { mount } from 'svelte'

// index.html leaves the static fallback visible on browsers too old for the app; never mount over it there
const IS_LEGACY_BROWSER = !document.getElementById('legacy-fallback').hidden

// Gate wraps App: the 18+ gate and terms come first, and the legal bar stays under every screen
const app = IS_LEGACY_BROWSER ? null : mount(Gate, {
  target: document.getElementById('app'),
});

export default app
