/*
  content.js
  Runs on every page load of the DVSA booking site.

  Works as a simple state machine. Each time the page loads we look at
  which page we're on and do the next step. The cycle is:

    View Booking page  ->  click Change on the date/time row
    Search pref page   ->  pick "earliest available" and hit Continue
    Calendar page      ->  scan for bookable dates that aren't our current one
                           found    -> click it, pick first time slot, Continue
                           not found -> wait N seconds, click Return to booking

  The page reload for the Imperva cookie reset (done by background.js every
  9 min) will land back on whatever page we were on. We handle that fine
  because we just detect the step again and carry on.

  One thing to note: after clicking a date on the calendar the time slots
  load via XHR (no full page reload). So we poll the DOM for them rather
  than waiting for a navigation event.
*/

(async function() {
  'use strict';

  if (!location.hostname.includes('driverpracticaltest.dvsa.gov.uk')) return;

  // just a small helper so we don't repeat this everywhere
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function log(msg) {
    console.log('[dvsa-checker]', msg);
  }

  async function setStatus(text) {
    await chrome.storage.local.set({ botStatus: text, lastUpdate: Date.now() });
    chrome.runtime.sendMessage({ type: 'STATUS_UPDATE' }).catch(() => {});
  }


  // -- captcha detection -----------------------------------------------------

  // Imperva puts up a full-page challenge with this URL pattern and body text.
  // Detect it so we can pause and wait for the user to solve it.
  function isCaptchaPage() {
    if (location.href.includes('eventId=proceed')) return true;
    const body = document.body?.innerText || '';
    if (body.includes('Additional security check is required')) return true;
    if (body.includes('I am human') && body.includes('Imperva')) return true;
    return false;
  }

  // poll until we're no longer on the challenge page (user ticked the box)
  // give them 5 minutes before we give up
  async function waitForHumanSolve() {
    const giveUp = Date.now() + 5 * 60 * 1000;
    while (Date.now() < giveUp) {
      await sleep(1500);
      if (!isCaptchaPage()) return true;
    }
    return false;
  }


  // -- step detection --------------------------------------------------------

  function getStep() {
    if (document.querySelector('#date-time-change'))           return 'view_booking';
    if (document.querySelector('#test-choice-earliest'))       return 'search_pref';
    if (document.querySelector('table.BookingCalendar-dates')) return 'calendar';
    return 'unknown';
  }


  // -- calendar parsing ------------------------------------------------------

  // returns bookable dates that aren't our currently booked slot,
  // sorted earliest first so we always try to grab the best one
  function getAvailableDates() {
    const cells = document.querySelectorAll('td[class*="BookingCalendar-date"]');
    const found = [];

    cells.forEach(cell => {
      const cls = cell.className;
      if (cls.includes('unavailable')) return;
      if (cls.includes('is-active'))   return; // this is our existing booking
      if (!cls.includes('bookable'))   return;

      const link = cell.querySelector('a[data-date]');
      if (!link) return;

      found.push({
        date:    link.getAttribute('data-date'),
        label:   link.textContent.trim(),
        element: link,
      });
    });

    found.sort((a, b) => new Date(a.date) - new Date(b.date));
    return found;
  }

  function getCurrentBookedDate() {
    const el = document.querySelector('td[class*="is-active"] a[data-date]');
    return el ? el.getAttribute('data-date') : null;
  }


  // -- time slot picker ------------------------------------------------------

  // after clicking a calendar date the time slot section reloads over XHR.
  // we don't get a page navigation, so we poll for the slots to appear.
  // tried a few selectors here because the class names might differ.
  async function waitForTimeSlots(timeoutMs = 12000) {
    const selectors = [
      'a.SlotPicker-slot--available',
      'a[class*="SlotPicker-slot"]:not([class*="active"]):not([class*="selected"])',
      'button[data-slot-id]:not(:disabled)',
      '[class*="SlotPicker"] a:not([class*="active"])',
    ];

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      for (const sel of selectors) {
        try {
          const els = Array.from(document.querySelectorAll(sel)).filter(el => {
            const c = (el.className || '').toLowerCase();
            return !c.includes('active') && !c.includes('selected') && !c.includes('booked');
          });
          if (els.length > 0) return els;
        } catch (_) {
          // selector might be invalid on this page variant, skip it
        }
      }
      await sleep(300);
    }
    return [];
  }

  // find the Continue/submit button after selecting a time slot.
  // try known IDs first, then fall back to any submit button, then text search.
  function findContinueBtn() {
    const byId = ['#slot-chosen-submit', '#driving-licence-submit', '#test-choice-submit'];
    for (const sel of byId) {
      const el = document.querySelector(sel);
      if (el && !el.disabled) return el;
    }

    // try submit inputs and buttons
    const submits = [
      ...document.querySelectorAll('input[type="submit"]:not(:disabled)'),
      ...document.querySelectorAll('button[type="submit"]:not(:disabled)'),
    ];
    if (submits.length) return submits[0];

    // last resort: find by text
    const all = [...document.querySelectorAll('button, a[class*="btn"], a[class*="button"]')];
    return all.find(el => (el.textContent || '').trim().toLowerCase().startsWith('continue')) || null;
  }


  // ==========================================================================
  // main
  // ==========================================================================

  const state = await chrome.storage.local.get([
    'botRunning', 'checkIntervalSec', 'currentBookedDate', 'onlyEarlier', 'autoBook',
  ]);

  if (!state.botRunning) {
    log('not running, standing by');
    return;
  }

  // handle captcha before anything else
  if (isCaptchaPage()) {
    log('captcha page detected, waiting for user');
    await setStatus('Security check on screen - please solve it manually');
    chrome.runtime.sendMessage({ type: 'CAPTCHA_HIT' });

    const solved = await waitForHumanSolve();
    if (!solved) {
      log('captcha not solved in time, stopping');
      await chrome.storage.local.set({ botRunning: false, botStatus: 'Stopped - captcha timeout' });
      return;
    }

    log('captcha solved, continuing');
    chrome.runtime.sendMessage({ type: 'CAPTCHA_DONE' });
    await setStatus('Captcha solved, resuming...');
    await sleep(1500);
    // fall through to step detection below
  }

  const intervalMs   = (state.checkIntervalSec || 45) * 1000;
  const onlyEarlier  = state.onlyEarlier !== false;
  const autoBook     = state.autoBook !== false;
  const bookedDate   = state.currentBookedDate || null;

  const step = getStep();
  log(`step: ${step}`);
  await setStatus(`Step: ${step}`);

  // let the page settle before we start clicking things
  await sleep(1800);


  // -- step 1: view booking page ---------------------------------------------

  if (step === 'view_booking') {
    await setStatus('Clicking Change on date/time...');

    const btn = document.querySelector('#date-time-change');
    if (!btn) {
      await setStatus('Error: Change button not found. Still logged in?');
      chrome.runtime.sendMessage({ type: 'BOT_ERROR', msg: 'Could not find the date Change button. Make sure you are logged in on the booking page.' });
      return;
    }

    btn.click();
    return;
  }


  // -- step 2: search preference page ----------------------------------------

  if (step === 'search_pref') {
    await setStatus('Selecting earliest available date...');

    const radio = document.querySelector('#test-choice-earliest');
    if (!radio) {
      await setStatus('Error: radio button not found');
      chrome.runtime.sendMessage({ type: 'BOT_ERROR', msg: 'Could not find the earliest-date radio button.' });
      return;
    }

    radio.click();
    await sleep(400);

    const cont = document.getElementById('driving-licence-submit');
    if (!cont) { await setStatus('Error: Continue button not found'); return; }
    cont.click();
    return;
  }


  // -- step 3: calendar page -------------------------------------------------

  if (step === 'calendar') {
    await setStatus('Scanning calendar...');

    // save our booked date the first time we see it
    const activeDateOnPage = getCurrentBookedDate();
    if (activeDateOnPage && !bookedDate) {
      await chrome.storage.local.set({ currentBookedDate: activeDateOnPage });
      log(`saved existing booking date: ${activeDateOnPage}`);
    }

    const available = getAvailableDates();
    log(`bookable dates found: ${available.length}`);

    // filter down to only dates before our current booking if that setting is on
    const cutoffStr = bookedDate || activeDateOnPage;
    let candidates  = available;
    if (onlyEarlier && cutoffStr) {
      const cutoff = new Date(cutoffStr).getTime();
      candidates   = available.filter(d => new Date(d.date).getTime() < cutoff);
      log(`after earlier filter: ${candidates.length}`);
    }

    // nothing found, wait and try again
    if (candidates.length === 0) {
      await setStatus(`Nothing found. Waiting ${intervalMs / 1000}s...`);
      await sleep(intervalMs);

      const { botRunning: stillOn } = await chrome.storage.local.get('botRunning');
      if (!stillOn) return;

      await setStatus('Going back to booking page...');

      // the "Return to existing booking" link is on this page,
      // use it rather than history.back() which can behave oddly
      const returnLink = Array.from(document.querySelectorAll('a'))
        .find(a => a.textContent.trim().toLowerCase().includes('return to existing booking'));

      if (returnLink) {
        returnLink.click();
      } else {
        log('return link not found, using history.back()');
        history.back();
      }
      return;
    }

    // found something
    log('earlier date(s) found: ' + candidates.map(d => d.date).join(', '));

    // if autoBook is off just alert and stop
    if (!autoBook) {
      await chrome.storage.local.set({
        botRunning: false,
        foundDates: candidates,
        botStatus: 'Earlier date found. Go book it.',
        lastUpdate: Date.now(),
      });
      chrome.runtime.sendMessage({ type: 'SLOT_FOUND', dates: candidates });
      return;
    }

    // autoBook is on - click the date, wait for time slots, click one, Continue
    const pick = candidates[0]; // grab the earliest
    log(`clicking date: ${pick.date}`);
    await setStatus(`Found ${pick.date} - selecting time slot...`);
    pick.element.click();

    log('waiting for time slots to load...');
    const slots = await waitForTimeSlots(12000);

    if (slots.length === 0) {
      // slot probably disappeared between us finding it and clicking it.
      // happens occasionally, just reload and scan again.
      log('no time slots appeared - slot may have gone. reloading.');
      await setStatus('Slot vanished, rescanning...');
      await sleep(2000);
      const { botRunning: stillOn } = await chrome.storage.local.get('botRunning');
      if (stillOn) location.reload();
      return;
    }

    const slot      = slots[0];
    const slotLabel = slot.textContent.trim() || 'first available';
    log(`clicking slot: ${slotLabel}`);
    await setStatus(`Selecting ${slotLabel}...`);
    slot.click();

    // small pause before hitting continue, let the selection register
    await sleep(700);

    let contBtn = findContinueBtn();
    if (!contBtn) {
      // give it another couple of seconds in case the button appears async
      await sleep(2000);
      contBtn = findContinueBtn();
    }

    if (!contBtn) {
      // couldn't find it but the slot is selected - tell the user to click it
      await chrome.storage.local.set({
        botRunning: false,
        foundDates: candidates,
        botStatus: `Slot ${slotLabel} selected but Continue not found - click it yourself now`,
        lastUpdate: Date.now(),
      });
      chrome.runtime.sendMessage({
        type: 'SLOT_FOUND',
        dates: candidates,
        warning: `Time ${slotLabel} is selected. Click Continue on the page immediately.`,
      });
      return;
    }

    log('clicking Continue');
    await setStatus('Clicking Continue...');
    contBtn.click();

    await chrome.storage.local.set({
      botRunning: false,
      foundDates: candidates,
      botStatus: `Slot held for ${pick.date}. Complete payment on the DVSA tab.`,
      lastUpdate: Date.now(),
    });
    chrome.runtime.sendMessage({ type: 'SLOT_HELD', dates: candidates });
    return;
  }


  // -- unknown page ----------------------------------------------------------

  if (step === 'unknown') {
    // could be the login page if the session expired
    const text = document.body?.innerText || '';
    const isLogin = text.includes('driving licence number') ||
                    document.querySelector('#driving-licence-number') ||
                    location.href.includes('login');

    if (isLogin) {
      log('session expired, login page detected');
      await chrome.storage.local.set({
        botRunning: false,
        botStatus: 'Stopped - session expired. Log in again then press Start.',
      });
      chrome.runtime.sendMessage({
        type: 'BOT_ERROR',
        msg: 'Session expired. Log back in to the DVSA site then press Start.',
      });
      return;
    }

    // something else, wait a bit and try going back
    log('unknown page, waiting 8s then going back');
    await setStatus('Unknown page, recovering...');
    await sleep(8000);

    const { botRunning: stillOn } = await chrome.storage.local.get('botRunning');
    if (stillOn) history.back();
  }

})();
