import * as THREE from 'three';
import { TrackballControls } from 'three/addons/controls/TrackballControls.js';
import { CSS3DRenderer, CSS3DObject } from 'three/addons/renderers/CSS3DRenderer.js';
import { CONFIG } from './config.js';

const SESSION_KEY = 'kasatria_session';
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

// ===========================================================================
// 1. Google Sign-In (OAuth 2.0 token flow via Google Identity Services)
//    The access token proves who the user is AND lets us read the Sheet
//    on their behalf, so the Sheet can stay private.
// ===========================================================================

let session = null; // { token, expiresAt, user }

function waitForGoogle() {
  return new Promise((resolve) => {
    const check = () => (window.google?.accounts?.oauth2 ? resolve() : setTimeout(check, 50));
    check();
  });
}

function loadSession() {
  try {
    const s = JSON.parse(sessionStorage.getItem(SESSION_KEY));
    // Treat tokens that expire within a minute as already expired.
    if (s && s.token && s.expiresAt - 60_000 > Date.now()) return s;
  } catch { /* ignore */ }
  sessionStorage.removeItem(SESSION_KEY);
  return null;
}

function showLoginError(msg) {
  document.getElementById('login-error').textContent = msg;
}

async function onToken(resp) {
  if (resp.error) {
    showLoginError('Sign-in failed: ' + (resp.error_description || resp.error));
    return;
  }
  if (!google.accounts.oauth2.hasGrantedAllScopes(resp, SHEETS_SCOPE)) {
    showLoginError('Please allow access to view your Google Sheets — the data is loaded from a Sheet.');
    return;
  }
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${resp.access_token}` },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const p = await res.json();
    session = {
      token: resp.access_token,
      expiresAt: Date.now() + Number(resp.expires_in) * 1000,
      user: { name: p.name, email: p.email, picture: p.picture },
    };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    startApp(session.user);
  } catch (err) {
    showLoginError('Could not read your Google profile: ' + err.message);
  }
}

async function initAuth() {
  session = loadSession();
  if (session) {
    startApp(session.user);
    return;
  }
  await waitForGoogle();
  const tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CONFIG.CLIENT_ID,
    scope: CONFIG.SCOPES,
    callback: onToken,
    error_callback: (err) => {
      // e.g. the user closed the popup
      if (err.type !== 'popup_closed') showLoginError('Sign-in failed: ' + (err.message || err.type));
    },
  });
  const btn = document.getElementById('google-signin');
  btn.disabled = false;
  btn.addEventListener('click', () => {
    showLoginError('');
    tokenClient.requestAccessToken({ prompt: 'select_account' });
  });
}

function signOut() {
  if (session?.token && window.google?.accounts?.oauth2) {
    google.accounts.oauth2.revoke(session.token, () => {});
  }
  sessionStorage.removeItem(SESSION_KEY);
  location.reload();
}

// ===========================================================================
// 2. Google Sheets data (read with the user's access token)
// ===========================================================================

async function fetchSheetRows() {
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${CONFIG.SHEET_ID}` +
    `/values/${encodeURIComponent(CONFIG.RANGE)}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${session.token}` } });
  if (res.status === 401) {
    // Token expired or revoked → back to the login screen.
    sessionStorage.removeItem(SESSION_KEY);
    location.reload();
    throw new Error('Session expired');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const msg = body.error?.message || `HTTP ${res.status}`;
    if (res.status === 403 || res.status === 404) {
      throw new Error(`${msg} — make sure this Google account has access to the Sheet.`);
    }
    throw new Error(msg);
  }
  const { values = [] } = await res.json();
  if (values.length < 2) throw new Error('Sheet is empty');

  // Find columns by header name so column order doesn't matter.
  const header = values[0].map((h) => h.trim().toLowerCase());
  const col = (name) => header.indexOf(name);
  const idx = {
    name: col('name'),
    photo: col('photo'),
    age: col('age'),
    country: col('country'),
    interest: col('interest'),
    worth: col('net worth'),
  };

  return values.slice(1)
    .filter((r) => r[idx.name])
    .map((r) => ({
      name: r[idx.name],
      photo: r[idx.photo] || '',
      age: r[idx.age] || '',
      country: r[idx.country] || '',
      interest: r[idx.interest] || '',
      worthText: r[idx.worth] || '',
      worth: parseFloat(String(r[idx.worth] || '0').replace(/[^0-9.\-]/g, '')) || 0,
    }));
}

// Red < $100K, Orange > $100K, Green > $200K
function worthClass(worth) {
  if (worth > 200000) return 'high';
  if (worth > 100000) return 'mid';
  return 'low';
}

// ===========================================================================
// 3. Three.js CSS3D scene (based on threejs.org css3d_periodictable)
// ===========================================================================

let camera, scene, renderer, controls;
const objects = [];
const targets = { table: [], sphere: [], helix: [], grid: [] };
let tween = null;

function createTile(person) {
  const el = document.createElement('div');
  el.className = 'element ' + worthClass(person.worth);

  const top = document.createElement('div');
  top.className = 'top';
  const country = document.createElement('span');
  country.textContent = person.country;
  const age = document.createElement('span');
  age.textContent = person.age;
  top.append(country, age);

  const img = document.createElement('img');
  img.className = 'photo';
  img.src = person.photo;
  img.alt = person.name;
  img.loading = 'lazy';

  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = person.name;

  const interest = document.createElement('div');
  interest.className = 'interest';
  interest.textContent = person.interest;

  const worth = document.createElement('div');
  worth.className = 'worth';
  worth.textContent = person.worthText;

  el.append(top, img, name, interest, worth);
  return el;
}

function buildLayouts(count) {
  const vector = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    // --- TABLE: 20 columns x 10 rows ---
    const col = i % 20;
    const row = Math.floor(i / 20);
    const t = new THREE.Object3D();
    t.position.x = (col - 9.5) * 140;
    t.position.y = -(row - 4.5) * 180;
    targets.table.push(t);

    // --- SPHERE ---
    const phi = Math.acos(-1 + (2 * i) / count);
    const theta = Math.sqrt(count * Math.PI) * phi;
    const s = new THREE.Object3D();
    s.position.setFromSphericalCoords(800, phi, theta);
    vector.copy(s.position).multiplyScalar(2);
    s.lookAt(vector);
    targets.sphere.push(s);

    // --- DOUBLE HELIX: even index -> strand A, odd -> strand B (offset by 180°) ---
    const strand = i % 2;
    const step = Math.floor(i / 2);
    const hTheta = step * 0.35 + Math.PI + strand * Math.PI;
    const hY = -(step * 16) + 800;
    const h = new THREE.Object3D();
    h.position.setFromCylindricalCoords(900, hTheta, hY);
    vector.x = h.position.x * 2;
    vector.y = h.position.y;
    vector.z = h.position.z * 2;
    h.lookAt(vector);
    targets.helix.push(h);

    // --- GRID: 5 (x) x 4 (y) x 10 (z) ---
    const g = new THREE.Object3D();
    g.position.x = (i % 5) * 400 - 800;
    g.position.y = -(Math.floor(i / 5) % 4) * 400 + 600;
    g.position.z = Math.floor(i / 20) * 1000 - 4500;
    targets.grid.push(g);
  }
}

function initScene(people) {
  camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 1, 10000);
  camera.position.z = 3000;
  scene = new THREE.Scene();

  people.forEach((person) => {
    const obj = new CSS3DObject(createTile(person));
    obj.position.set(Math.random() * 4000 - 2000, Math.random() * 4000 - 2000, Math.random() * 4000 - 2000);
    scene.add(obj);
    objects.push(obj);
  });

  buildLayouts(people.length);

  renderer = new CSS3DRenderer();
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.getElementById('container').appendChild(renderer.domElement);

  controls = new TrackballControls(camera, renderer.domElement);
  controls.minDistance = 500;
  controls.maxDistance = 8000;

  for (const key of Object.keys(targets)) {
    document.getElementById(key).addEventListener('click', () => transform(targets[key], 2000));
  }

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  transform(targets.table, 2000);
  animate();
}

// Small built-in tween (same feel as the demo's TWEEN Exponential.InOut).
const easeInOutExpo = (t) =>
  t === 0 ? 0 : t === 1 ? 1 : t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2;

function transform(layout, duration) {
  tween = {
    start: performance.now(),
    items: objects.map((obj, i) => ({
      obj,
      fromPos: obj.position.clone(),
      fromRot: obj.rotation.clone(),
      to: layout[i],
      dur: Math.random() * duration + duration,
    })),
  };
}

function updateTween(now) {
  if (!tween) return;
  let done = true;
  for (const it of tween.items) {
    const t = Math.min((now - tween.start) / it.dur, 1);
    if (t < 1) done = false;
    const e = easeInOutExpo(t);
    it.obj.position.lerpVectors(it.fromPos, it.to.position, e);
    it.obj.rotation.set(
      it.fromRot.x + (it.to.rotation.x - it.fromRot.x) * e,
      it.fromRot.y + (it.to.rotation.y - it.fromRot.y) * e,
      it.fromRot.z + (it.to.rotation.z - it.fromRot.z) * e
    );
  }
  if (done) tween = null;
}

function animate(now = performance.now()) {
  requestAnimationFrame(animate);
  updateTween(now);
  controls.update();
  renderer.render(scene, camera);
}

// ===========================================================================
// 4. App start
// ===========================================================================

let started = false;

async function startApp(user) {
  if (started) return;
  started = true;

  document.getElementById('login-view').hidden = true;
  document.getElementById('app-view').hidden = false;
  document.getElementById('user-name').textContent = user.name || user.email || '';
  if (user.picture) document.getElementById('user-pic').src = user.picture;
  document.getElementById('signout').addEventListener('click', signOut);

  const status = document.getElementById('status');
  try {
    const people = await fetchSheetRows();
    status.hidden = true;
    initScene(people);
  } catch (err) {
    status.textContent = 'Could not load Google Sheet data: ' + err.message;
    console.error(err);
  }
}

initAuth();
