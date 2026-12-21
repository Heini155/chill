import { Queue } from './queue.js';

const $ = id => document.getElementById(id);
const audio = $('audio');
const storageKey = 'chill-session-v1';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(storageKey)) || {}; } catch {}
let queue;
let tracks = new Map();
let repeat = saved.repeat === true;
let restorePosition = 0;
let sleepDeadline = 0;
let sleepVolume = null;
let retry = 0;
let failed = new Set();
let retryTimer;
let stallTimer;
let generation = 0;
let wantsPlayback = false;
let lastSaved = 0;
let seeking = false;
let lastAudioPosition = 0;
let preloaded = null;
let currentBlobUrl = null;
let alwaysOn = false;
let wakeLock = null;
let wakeLockPending = false;
const volume = Number.isFinite(saved.volume) ? Math.max(0, Math.min(1, saved.volume)) : 1;
let volumeSupported = false;
try {
  audio.volume = 0.5;
  volumeSupported = audio.volume === 0.5;
  audio.volume = volume;
} catch {}
$('volume-row').hidden = !volumeSupported;
$('volume').value = volume;
$('repeat').setAttribute('aria-pressed', repeat);
$('shuffle').setAttribute('aria-pressed', saved.shuffle !== false);

const wakeButton = $('always-on');
const wakeStatus = $('wake-status');
if (!navigator.wakeLock) {
  wakeButton.disabled = true;
  wakeStatus.textContent = 'Vom Browser nicht unterstützt';
}

async function releaseWakeLock() {
  const lock = wakeLock;
  wakeLock = null;
  if (lock) {
    try { await lock.release(); } catch {}
  }
}

async function syncWakeLock() {
  wakeButton.setAttribute('aria-pressed', alwaysOn);
  if (!navigator.wakeLock) return;
  if (!alwaysOn || document.hidden) {
    wakeStatus.textContent = alwaysOn ? 'Wartet auf sichtbare App' : '';
    await releaseWakeLock();
    return;
  }
  if (wakeLock || wakeLockPending) return;
  wakeLockPending = true;
  wakeStatus.textContent = 'Wird aktiviert …';
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (!alwaysOn || document.hidden) {
      await lock.release();
      return;
    }
    wakeLock = lock;
    wakeStatus.textContent = 'Bildschirm bleibt an';
    lock.addEventListener('release', () => {
      if (wakeLock !== lock) return;
      wakeLock = null;
      wakeStatus.textContent = 'Bildschirm kann ausgehen';
    });
  } catch {
    if (alwaysOn) wakeStatus.textContent = 'Vom System nicht verfügbar';
  } finally {
    wakeLockPending = false;
  }
}

wakeButton.addEventListener('click', () => {
  alwaysOn = !alwaysOn;
  syncWakeLock();
});

function save() {
  if (!queue) return;
  try {
    localStorage.setItem(storageKey, JSON.stringify({
      ...queue.snapshot(), position: restorePosition || audio.currentTime || 0,
      volume: Number($('volume').value), repeat, crossfade: 0
    }));
  } catch {}
}

function time(seconds) {
  seconds = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function position() {
  const duration = Number.isFinite(audio.duration) ? audio.duration : tracks.get(queue?.current)?.duration || 0;
  $('seek').max = duration || 1;
  $('seek').disabled = !Number.isFinite(audio.duration) || audio.duration <= 0;
  if (!seeking) $('seek').value = restorePosition || audio.currentTime || 0;
  $('elapsed').textContent = time(seeking ? Number($('seek').value) : restorePosition || audio.currentTime);
  $('duration').textContent = time(duration);
  try {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      navigator.mediaSession?.setPositionState({ duration: audio.duration,
        playbackRate: audio.playbackRate, position: Math.min(audio.currentTime, audio.duration) });
    } else navigator.mediaSession?.setPositionState();
  } catch {}
}

function updatePlaying() {
  const playing = wantsPlayback || !audio.paused;
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Wiedergabe');
  $('play-icon').setAttribute('d', playing ? 'M8 5h3v14H8zM15 5h3v14h-3z' : 'M8 5 19 12 8 19z');
  if (navigator.mediaSession) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
}

function renderTracks() {
  if (!$('library').open) return;
  const query = $('search').value.toLocaleLowerCase().trim();
  const fragment = document.createDocumentFragment();
  for (const track of tracks.values()) {
    if (![track.title, track.artist || ''].join(' ').toLocaleLowerCase().includes(query)) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.id = track.id;
    button.textContent = track.title + (track.artist ? ' · ' + track.artist : '');
    if (track.id === queue?.current) button.setAttribute('aria-current', 'true');
    fragment.append(button);
  }
  $('tracks').replaceChildren(fragment);
}

// Keep only the next track in memory. The service worker never caches music.
function clearPreload() {
  if (preloaded) {
    preloaded.controller.abort();
    if (preloaded.url) URL.revokeObjectURL(preloaded.url);
    preloaded = null;
  }
  $('buffer-status').textContent = '';
}

async function preloadNext() {
  if (!queue || !wantsPlayback || repeat || navigator.connection?.saveData) {
    clearPreload();
    return;
  }
  const id = queue.peekNext();
  const track = tracks.get(id);
  if (!track || id === queue.current || !track.bytes || track.bytes > 32 * 1024 * 1024) {
    clearPreload();
    return;
  }
  if (preloaded?.id === id) return;
  clearPreload();
  const entry = { id, controller: new AbortController(), url: null };
  preloaded = entry;
  $('buffer-status').textContent = 'Nächster Titel lädt …';
  save();
  try {
    const response = await fetch(track.url, {
      signal: entry.controller.signal, cache: 'no-store'
    });
    if (!response.ok) throw new Error('Audio download');
    const blob = await response.blob();
    if (preloaded !== entry) return;
    if (blob.size !== track.bytes) throw new Error('Incomplete audio download');
    entry.url = URL.createObjectURL(blob);
    $('buffer-status').textContent = 'Nächster Titel vorgeladen';
  } catch {
    if (preloaded === entry) {
      // Retain the entry until the next playback change to avoid retry loops.
      $('buffer-status').textContent = 'Vorabladen nicht möglich';
    }
  }
}

function load(id, play = false, offset = 0, recovering = false) {
  const track = tracks.get(id);
  if (!track) return;
  generation++;
  clearTimeout(retryTimer);
  retryTimer = undefined;
  clearTimeout(stallTimer);
  if (!recovering) { retry = 0; failed.clear(); }
  wantsPlayback = play;
  if (!play) audio.pause();
  restorePosition = offset;
  lastAudioPosition = offset;
  const readyUrl = preloaded?.id === id ? preloaded.url : null;
  if (readyUrl) preloaded.url = null;
  clearPreload();
  audio.src = readyUrl || track.url;
  if (currentBlobUrl) URL.revokeObjectURL(currentBlobUrl);
  currentBlobUrl = readyUrl;
  updateLoop();
  if (play) start();
  $('title').textContent = track.title;
  $('artist').textContent = track.artist || '';
  $('status').textContent = '';
  $('play').disabled = false;
  if (navigator.mediaSession && typeof MediaMetadata !== 'undefined') {
    navigator.mediaSession.metadata = new MediaMetadata({ title: track.title, artist: track.artist || 'CHILL' });
  }
  renderTracks();
  position();
  save();
}

async function start() {
  if (!queue?.current) return;
  wantsPlayback = true;
  updateLoop();
  updatePlaying();
  const token = generation;
  try {
    await audio.play();
  } catch (error) {
    if (token !== generation || !wantsPlayback || error.name === 'AbortError') return;
    if (error.name === 'NotAllowedError') {
      wantsPlayback = false;
      updateLoop();
      updatePlaying();
      $('status').textContent = 'Zum Starten Wiedergabe drücken.';
    } else if (!audio.error) {
      recover();
    }
  }
}

function pause() {
  wantsPlayback = false;
  clearTimeout(retryTimer);
  retryTimer = undefined;
  clearTimeout(stallTimer);
  audio.pause();
  clearPreload();
  updateLoop();
  updatePlaying();
  save();
}

function next(play = wantsPlayback) {
  if (queue?.current) load(queue.next(), play);
}

function previous() {
  if (!queue?.current) return;
  load(queue.previous(), wantsPlayback);
}

function recover() {
  if (!wantsPlayback || retryTimer) return;
  const token = generation;
  if (retry < 1) {
    retry++;
    $('status').textContent = 'Verbindung wird erneut versucht …';
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      if (token !== generation || !wantsPlayback) return;
      load(queue.current, true, audio.currentTime || restorePosition, true);
    }, 1200);
    return;
  }
  failed.add(queue.current);
  retry = 0;
  if (failed.size >= tracks.size) {
    pause();
    $('status').textContent = 'Keine Musik erreichbar. Bitte Verbindung prüfen.';
    return;
  }
  // Skip already failed titles even when traversing an old history or a new cycle.
  let id;
  for (let i = 0; i <= tracks.size + queue.future.length; i++) {
    id = queue.next();
    if (!failed.has(id)) { load(id, true, 0, true); return; }
  }
  pause();
  $('status').textContent = 'Wiedergabe konnte nicht fortgesetzt werden.';
}

function seekTo(value) {
  if (Number.isFinite(audio.duration)) {
    restorePosition = 0;
    lastAudioPosition = Math.max(0, Math.min(audio.duration, value));
    audio.currentTime = lastAudioPosition;
    position();
    save();
  }
}

function restoreVolume() {
  if (sleepVolume !== null) {
    audio.volume = sleepVolume;
    sleepVolume = null;
  }
}

function checkSleep() {
  if (!sleepDeadline) return false;
  const remaining = sleepDeadline - Date.now();
  if (remaining <= 0) {
    sleepDeadline = 0;
    alwaysOn = false;
    syncWakeLock();
    pause();
    restoreVolume();
    $('sleep').value = '0';
    $('sleep-status').textContent = 'Sleep-Timer beendet.';
    return true;
  }
  $('sleep-status').textContent = time(remaining / 1000) + ' verbleibend';
  if (volumeSupported && remaining < 10000) {
    if (sleepVolume === null) sleepVolume = Number($('volume').value);
    audio.volume = sleepVolume * remaining / 10000;
  }
  return false;
}

$('play').addEventListener('click', () => {
  if (wantsPlayback || !audio.paused) pause();
  else {
    failed.clear();
    retry = 0;
    if (audio.error) load(queue.current, true);
    else start();
  }
});
$('next').addEventListener('click', () => next());
$('previous').addEventListener('click', previous);
$('shuffle').addEventListener('click', () => {
  if (!queue) return;
  queue.setShuffle(!queue.shuffle);
  preloadNext();
  $('shuffle').setAttribute('aria-pressed', queue.shuffle);
  save();
});
$('repeat').addEventListener('click', () => {
  repeat = !repeat;
  preloadNext();
  updateLoop();
  $('repeat').setAttribute('aria-pressed', repeat);
  save();
});
$('seek').addEventListener('input', () => { seeking = true; position(); });
$('seek').addEventListener('change', () => { seeking = false; seekTo(Number($('seek').value)); });
$('volume').addEventListener('input', () => {
  restoreVolume();
  audio.volume = Number($('volume').value);
  save();
});
$('sleep').addEventListener('change', () => {
  restoreVolume();
  sleepDeadline = Number($('sleep').value) ? Date.now() + Number($('sleep').value) * 60000 : 0;
  $('sleep-status').textContent = '';
  checkSleep();
});
$('library').addEventListener('toggle', renderTracks);
$('search').addEventListener('input', renderTracks);
$('tracks').addEventListener('click', event => {
  const id = event.target.closest('button')?.dataset.id;
  if (id && queue) load(queue.select(id), true);
});
audio.addEventListener('loadedmetadata', () => {
  if (restorePosition) {
    audio.currentTime = Math.min(restorePosition, audio.duration || restorePosition);
    lastAudioPosition = audio.currentTime;
    restorePosition = 0;
  }
  position();
});
audio.addEventListener('timeupdate', () => {
  if (advanceEnded() || advanceLoop()) return;
  position();
  checkSleep();
  if (Date.now() - lastSaved > 5000) { lastSaved = Date.now(); save(); }
});
audio.addEventListener('play', updatePlaying);
audio.addEventListener('pause', updatePlaying);
audio.addEventListener('waiting', () => {
  clearTimeout(stallTimer);
  if (wantsPlayback) stallTimer = setTimeout(recover, 20000);
});
audio.addEventListener('playing', () => {
  clearTimeout(stallTimer);
  $('status').textContent = '';
  if (!checkSleep()) preloadNext();
});
// A native loop keeps audio active at the boundary, even if the browser delays
// JavaScript in the background. Advance on the native rewind without cutting audio.
function updateLoop() {
  audio.loop = repeat || (document.hidden && wantsPlayback);
}

function advanceLoop() {
  const previous = lastAudioPosition;
  lastAudioPosition = audio.currentTime;
  if (!audio.loop || repeat || !wantsPlayback || audio.paused ||
      audio.readyState < 1 || previous - lastAudioPosition < 1) return false;
  if (checkSleep()) return true;
  completeTrack();
  return true;
}

function completeTrack() {
  failed.clear();
  retry = 0;
  if (repeat) load(queue.current, true);
  else next(true);
}

function advanceEnded() {
  if (!audio.ended || checkSleep() || !wantsPlayback) return false;
  completeTrack();
  return true;
}
audio.addEventListener('ended', advanceEnded);
audio.addEventListener('error', () => {
  if (wantsPlayback) recover();
  else $('status').textContent = 'Titel nicht verfügbar. Wiedergabe erneut versuchen.';
});
audio.addEventListener('seeked', () => {
  if (!advanceLoop()) save();
});
setInterval(checkSleep, 1000);
document.addEventListener('visibilitychange', () => {
  syncWakeLock();
  if (!checkSleep()) {
    if (!advanceEnded()) advanceLoop();
  }
  updateLoop();
  save();
});
window.addEventListener('pagehide', () => {
  releaseWakeLock();
  save();
});
window.addEventListener('pageshow', syncWakeLock);
if (navigator.mediaSession) {
  const actions = {
    play: () => { if (audio.error) load(queue.current, true); else start(); },
    pause, stop: pause, nexttrack: () => next(true), previoustrack: previous,
    seekbackward: event => seekTo(audio.currentTime - (event.seekOffset || 10)),
    seekforward: event => seekTo(audio.currentTime + (event.seekOffset || 10)),
    seekto: event => seekTo(event.seekTime)
  };
  for (const [action, handler] of Object.entries(actions)) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch {}
  }
}

try {
  const response = await fetch('playlist.json');
  if (!response.ok) throw new Error('Playlist');
  const playlist = await response.json();
  tracks = new Map(playlist.map(track => [track.id, track]));
  queue = new Queue([...tracks.keys()], saved);
  $('count').textContent = tracks.size + ' Titel';
  if (queue.current) load(queue.current, false, queue.current === saved.current ? Math.max(0, Number(saved.position) || 0) : 0);
  else $('title').textContent = 'Keine Titel verfügbar';
  renderTracks();
} catch {
  $('title').textContent = 'Playlist nicht verfügbar';
  $('status').textContent = 'Bitte Verbindung prüfen und die Seite neu laden.';
}

if ('serviceWorker' in navigator) {
  try {
    const registration = await navigator.serviceWorker.register('./sw.js');
    const offerUpdate = () => {
      if (registration.waiting && navigator.serviceWorker.controller) $('update').hidden = false;
    };
    offerUpdate();
    registration.addEventListener('updatefound', () => {
      registration.installing?.addEventListener('statechange', offerUpdate);
    });
    let refreshing = false;
    $('update').addEventListener('click', () => {
      save();
      refreshing = true;
      registration.waiting?.postMessage('activate');
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) location.reload();
    });
  } catch {}
}
