/*
  popup.js
  Handles the extension popup UI.

  Reads from chrome.storage.local to render state, polls every 2 seconds
  while open. Settings are saved immediately on change.

  The imperva bar shows how far through the 9-minute reset window we are.
  When it fills up the background script fires clearImpervaCookies() and
  reloads the tab. The bar is mainly there so you can see the thing is
  actually running and doing something.
*/

'use strict';

const IMPERVA_RESET_SEC = 9 * 60; // keep in sync with background.js

// grab all the DOM elements upfront
const statusText       = document.getElementById('statusText');
const lastUpdateEl     = document.getElementById('lastUpdate');
const statusSection    = document.getElementById('statusSection');
const captchaSection   = document.getElementById('captchaSection');
const impervaSection   = document.getElementById('impervaSection');
const barFill          = document.getElementById('barFill');
const impervaCountdown = document.getElementById('impervaCountdown');
const impervaNote      = document.getElementById('impervaNote');
const foundSection     = document.getElementById('foundSection');
const datesList        = document.getElementById('datesList');
const btnStart         = document.getElementById('btnStart');
const btnStop          = document.getElementById('btnStop');
const intervalInput    = document.getElementById('intervalInput');
const autoBook         = document.getElementById('autoBook');
const earlierOnly      = document.getElementById('earlierOnly');
const siteWarning      = document.getElementById('siteWarning');


// -- helpers ------------------------------------------------------------------

function timeAgo(ts) {
  if (!ts) return '';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 5)  return 'just now';
  if (s < 60) return `${s}s ago`;
  return `${Math.round(s / 60)}m ago`;
}

function fmtDate(str) {
  // format "2026-05-10" as "Sat 10 May 2026"
  try {
    return new Date(str).toLocaleDateString('en-GB', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    });
  } catch (_) {
    return str;
  }
}

function fmtCountdown(totalSec) {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}


// -- imperva bar update -------------------------------------------------------

function updateImpervaBar(running, lastReset) {
  if (!running || !lastReset) return;

  const elapsed   = Math.floor((Date.now() - lastReset) / 1000);
  const remaining = Math.max(0, IMPERVA_RESET_SEC - elapsed);
  const pct       = Math.min(100, (elapsed / IMPERVA_RESET_SEC) * 100);

  barFill.style.width            = pct + '%';
  impervaCountdown.textContent   = fmtCountdown(remaining);
}


// -- main render --------------------------------------------------------------

async function render() {
  const data = await chrome.storage.local.get([
    'botRunning', 'botStatus', 'foundDates', 'lastUpdate',
    'checkIntervalSec', 'onlyEarlier', 'autoBook',
    'lastImpervaReset', 'impervaResetCount',
  ]);

  const running = !!data.botRunning;
  const found   = data.foundDates || [];
  const status  = data.botStatus  || 'Idle';

  // sync settings fields with stored values
  if (data.checkIntervalSec) intervalInput.value = data.checkIntervalSec;
  autoBook.checked    = data.autoBook    !== false;
  earlierOnly.checked = data.onlyEarlier !== false;

  // flip body class for running state (inverts status block)
  document.body.classList.toggle('running', running && !found.length);

  // status text
  statusText.textContent = status;
  lastUpdateEl.textContent = data.lastUpdate ? `updated ${timeAgo(data.lastUpdate)}` : '';

  // captcha alert
  const isCaptcha = status.toLowerCase().includes('security check') ||
                    status.toLowerCase().includes('captcha');
  captchaSection.classList.toggle('show', isCaptcha);

  // imperva bar (only visible when running)
  updateImpervaBar(running, data.lastImpervaReset);

  // reset count note
  if (data.impervaResetCount > 0) {
    impervaNote.textContent = `Reset ${data.impervaResetCount}x so far`;
  }

  // found dates block
  if (found.length > 0) {
    foundSection.classList.add('show');
    datesList.innerHTML = found
      .map(d => `<span>${fmtDate(d.date || d)}</span>`)
      .join('');
  } else {
    foundSection.classList.remove('show');
  }

  // buttons
  btnStart.disabled = running || found.length > 0;
  btnStop.disabled  = !running;
}


// -- check we're actually on the dvsa site ------------------------------------

async function checkSite() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const onSite = !!tab?.url?.includes('driverpracticaltest.dvsa.gov.uk');
  siteWarning.classList.toggle('show', !onSite);
  return onSite;
}


// -- start button -------------------------------------------------------------

btnStart.addEventListener('click', async () => {
  const onSite = await checkSite();
  if (!onSite) return;

  const interval = Math.max(20, Math.min(300, parseInt(intervalInput.value) || 45));

  await chrome.storage.local.set({
    botRunning:       true,
    checkIntervalSec: interval,
    onlyEarlier:      earlierOnly.checked,
    autoBook:         autoBook.checked,
    botStatus:        'Starting...',
    foundDates:       [],
    lastUpdate:       Date.now(),
    lastImpervaReset: Date.now(),
    impervaResetCount: 0,
  });

  chrome.runtime.sendMessage({ type: 'START_BOT' });

  // reload the tab to kick off the content script cycle
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) chrome.tabs.reload(tab.id);

  window.close(); // close popup so user can see the tab
});


// -- stop button --------------------------------------------------------------

btnStop.addEventListener('click', async () => {
  await chrome.storage.local.set({
    botRunning: false,
    botStatus:  'Stopped.',
    lastUpdate: Date.now(),
  });
  chrome.runtime.sendMessage({ type: 'STOP_BOT' });
  await render();
});


// -- save settings on change --------------------------------------------------

intervalInput.addEventListener('change', async () => {
  const v = Math.max(20, Math.min(300, parseInt(intervalInput.value) || 45));
  intervalInput.value = v;
  await chrome.storage.local.set({ checkIntervalSec: v });
});

autoBook.addEventListener('change', () =>
  chrome.storage.local.set({ autoBook: autoBook.checked })
);

earlierOnly.addEventListener('change', () =>
  chrome.storage.local.set({ onlyEarlier: earlierOnly.checked })
);


// -- listen for messages from content/background ------------------------------

chrome.runtime.onMessage.addListener(msg => {
  if (['STATUS_UPDATE', 'SLOT_FOUND', 'SLOT_HELD', 'CAPTCHA_HIT', 'CAPTCHA_DONE'].includes(msg.type)) {
    render();
  }
});


// -- poll every 2s while popup is open ----------------------------------------
// needed for the imperva countdown and the "updated Xs ago" text

const poll = setInterval(render, 2000);
window.addEventListener('unload', () => clearInterval(poll));


// -- init ---------------------------------------------------------------------

(async () => {
  await checkSite();
  await render();
})();
