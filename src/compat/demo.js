// Mounts the compatibility panel on its own, against the app's simulated people. Local demo only (demo.html).
import { mount } from 'svelte';
import '../app.css';
import PEOPLE from '../lib/profiles.json';
import { Compat, CompatPanel } from './index.js';

const target = /** @type {HTMLElement} */ (document.getElementById('compat-demo'));

mount(CompatPanel, { target, props: { compat: new Compat(), people: PEOPLE } });
