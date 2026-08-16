/*
  background.js
  Service worker for the DVSA slot checker.

  Two main jobs:
    1. Fire a Chrome notification when the content script finds a slot
    2. Clear Imperva tracking cookies every 9 minutes so we don't get
       hit with the hCaptcha challenge page

  The Imperva thing is the interesting bit. The site uses a WAF that
  fingerprints your session and challenges you roughly every 11 minutes
  of automated-looking navigation. If we nuke only the Imperva cookies
  (reese84, incap_ses_*, nlbi_*, etc.) and let the page reload, their
  own JS re-fingerprints the real browser automatically, no CAPTCHA,
  and the 11-minute clock starts over. The login session (JSESSIONID)
  stays untouched so you don't get logged out.

  Alarms used:
    dvsa_watchdog      - checks the bot hasn't stalled (every 5 min)
    dvsa_imperva_reset - fires the cookie clear + reload (every 9 min)
*/

'use strict';

const DVSA_DOMAIN          = 'driverpracticaltest.dvsa.gov.uk';
const WATCHDOG_ALARM       = 'dvsa_watchdog';
const IMPERVA_ALARM        = 'dvsa_imperva_reset';
const IMPERVA_RESET_MINS   = 9;
const WATCHDOG_MINS        = 5;

// these are all the cookies Imperva sets for tracking/fingerprinting.
// anything not in this list we leave alone (JSESSIONID etc.)
const IMPERVA_PREFIXES = [
  'reese84',
  'incap_ses_',
  'nlbi_',
  'visid_incap_',
  'incap_wafapi_sh_',
  'incap_sh_',
  'AWSALB',
  'AWSALBCORS',
];

function isImpervaCookie(name) {
  return IMPERVA_PREFIXES.some(p => name === p || name.startsWith(p));
}


// -- cookie reset -------------------------------------------------------------

async function clearImpervaCookies() {
  return new Promise(resolve => {
    chrome.cookies.getAll({ domain: DVSA_DOMAIN }, async cookies => {
      const toDelete = cookies.filter(c => isImpervaCookie(c.name));
      const keeping  = cookies.filter(c => !isImpervaCookie(c.name));

      console.log('[dvsa] imperva reset: deleting', toDelete.map(c => c.name));
      console.log('[dvsa] imperva reset: keeping',  keeping.map(c => c.name));

      // delete each one
      for (const cookie of toDelete) {
        // cookies.remove needs a URL, not just a domain
        const scheme = cookie.secure ? 'https' : 'http';
        const host   = cookie.domain.replace(/^\./, '');
        const url    = `${scheme}://${host}${cookie.path}`;
        await new Promise(r => chrome.cookies.remove({ url, name: cookie.name }, r));
      }

      // update the counter so popup can show "reset N times"
      const { impervaResetCount = 0 } = await chrome.storage.local.get('impervaResetCount');
      await chrome.storage.local.set({
        lastImpervaReset: Date.now(),
        impervaResetCount: impervaResetCount + 1,
      });

      resolve(toDelete.length);
    });
  });
}

async function doImpervaReset() {
  const { botRunning } = await chrome.storage.local.get('botRunning');
  if (!botRunning) return;

  console.log('[dvsa] running imperva cookie reset');

  await chrome.storage.local.set({
    botStatus: 'Resetting session cookies...',
    lastUpdate: Date.now(),
  });

  const n = await clearImpervaCookies();

  // small pause before reload so the deletions actually propagate
  await new Promise(r => setTimeout(r, 800));

  const tabs = await new Promise(r =>
    chrome.tabs.query({ url: `https://${DVSA_DOMAIN}/*` }, r)
  );

  if (tabs.length > 0) {
    await chrome.tabs.reload(tabs[0].id);
    console.log(`[dvsa] reloaded tab, cleared ${n} imperva cookies`);
  } else {
    console.log('[dvsa] no dvsa tab found, skipping reload');
  }
}


// -- alarms ------------------------------------------------------------------

function startAlarms() {
  chrome.alarms.create(WATCHDOG_ALARM, {
    delayInMinutes: WATCHDOG_MINS,
    periodInMinutes: WATCHDOG_MINS,
  });

  chrome.alarms.create(IMPERVA_ALARM, {
    delayInMinutes: IMPERVA_RESET_MINS,
    periodInMinutes: IMPERVA_RESET_MINS,
  });

  console.log('[dvsa] alarms started');
}

function stopAlarms() {
  chrome.alarms.clear(WATCHDOG_ALARM);
  chrome.alarms.clear(IMPERVA_ALARM);
  console.log('[dvsa] alarms stopped');
}

chrome.alarms.onAlarm.addListener(async alarm => {

  if (alarm.name === IMPERVA_ALARM) {
    await doImpervaReset();
    return;
  }

  if (alarm.name === WATCHDOG_ALARM) {
    const { botRunning, lastUpdate } = await chrome.storage.local.get(['botRunning', 'lastUpdate']);
    if (!botRunning) { stopAlarms(); return; }

    const elapsed = Date.now() - (lastUpdate || 0);
    const stale   = (WATCHDOG_MINS + 1) * 60 * 1000;

    if (elapsed > stale) {
      chrome.notifications.create('watchdog', {
        type: 'basic',
        title: 'DVSA Checker - possible stall',
        message: `No activity for ${Math.round(elapsed / 60000)} minutes. Check the tab is still open and logged in.`,
        iconUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      });
    }
  }
});


// -- message handler ---------------------------------------------------------

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.type) {

    case 'START_BOT':
      startAlarms();
      break;

    case 'STOP_BOT':
      stopAlarms();
      break;

    case 'SLOT_FOUND':
      stopAlarms();
      chrome.notifications.create('slot_found', {
        type: 'basic',
        title: 'DVSA - Earlier slot found',
        message: `Date(s): ${msg.dates.map(d => d.date || d).join(', ')}. Go to the DVSA tab now.`,
        iconUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        priority: 2,
        requireInteraction: true,
      });
      break;

    case 'SLOT_HELD':
      stopAlarms();
      chrome.notifications.create('slot_held', {
        type: 'basic',
        title: 'DVSA - Slot held, finish booking',
        message: `Slot on ${msg.dates[0]?.date || 'new date'} selected. Go complete payment NOW before it expires.`,
        iconUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        priority: 2,
        requireInteraction: true,
      });
      break;

    case 'CAPTCHA_HIT':
      // pause the imperva reset while user solves the captcha,
      // otherwise we might reload the tab mid-solve
      chrome.alarms.clear(IMPERVA_ALARM);
      chrome.notifications.create('captcha', {
        type: 'basic',
        title: 'DVSA - Security check',
        message: 'Imperva is asking you to prove you\'re human. Tick the checkbox on the DVSA tab. Bot will resume once done.',
        iconUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        priority: 2,
        requireInteraction: true,
      });
      break;

    case 'CAPTCHA_DONE':
      // re-arm the reset alarm now the user has solved it
      chrome.alarms.create(IMPERVA_ALARM, {
        delayInMinutes: IMPERVA_RESET_MINS,
        periodInMinutes: IMPERVA_RESET_MINS,
      });
      chrome.notifications.clear('captcha');
      break;

    case 'BOT_ERROR':
      chrome.notifications.create('error', {
        type: 'basic',
        title: 'DVSA Checker - Error',
        message: msg.msg || 'Something went wrong. Check the tab.',
        iconUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      });
      break;
  }
  return false;
});


// -- notification click - just focus the dvsa tab ----------------------------

chrome.notifications.onClicked.addListener(notifId => {
  chrome.notifications.clear(notifId);
  chrome.tabs.query({ url: `https://${DVSA_DOMAIN}/*` }, tabs => {
    if (!tabs.length) return;
    chrome.tabs.update(tabs[0].id, { active: true });
    chrome.windows.update(tabs[0].windowId, { focused: true });
  });
});


// -- first install defaults --------------------------------------------------

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({
    botRunning: false,
    checkIntervalSec: 45,
    onlyEarlier: true,
    autoBook: true,
    botStatus: 'Idle. Log in to the DVSA site then press Start.',
    foundDates: [],
    lastUpdate: 0,
    lastImpervaReset: 0,
    impervaResetCount: 0,
  });
});
