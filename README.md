# DVSA Test Slot Checker (Chrome Extension)

A Chrome extension I wrote to watch the DVSA practical driving test booking
site for earlier available slots and grab one automatically when it appeared.

It worked. I got an earlier test date with it. Then I passed my test, lost
access to the booking site, and couldn't keep up with the anti-bot updates
DVSA kept rolling out. Posting the code here in case it's useful to anyone
who wants to pick it up and take it further.

---

## Background

If you've tried booking a UK practical driving test in the last couple of
years you'll know the wait times are brutal — 22 weeks on average as of 2026,
up from about 5 weeks pre-pandemic. The backlog hit roughly 670,000 tests.

Part of the reason is bots. Commercial "fast pass" services were using
automated tools to bulk-buy slots and resell them for £200–£500 above the
official £62 fee. DVSA estimated they were losing around 10,000 legitimate
slots per month to this.

My situation was simpler: I had a test booked in April 2026 but wanted an
earlier slot, and checking the calendar manually every hour wasn't realistic.
So I built this.

---

## What it does

The extension runs inside a Chrome tab where you're already logged in to the
DVSA booking site. It doesn't make any external requests or connect to anything
outside the browser — it just clicks through the pages the way you would:

1. Clicks "Change" on the date/time of your existing booking
2. Selects "Show earliest available date" and hits Continue
3. Reads the calendar HTML to see if any bookable dates have appeared
4. If nothing is there, waits (configurable, default 45s) then clicks
   "Return to existing booking" and starts the cycle again
5. If an earlier date appears, it clicks it, selects the first available
   time slot, and clicks Continue to hold the spot
6. Sends you a Chrome notification and stops

Because the DVSA site is protected by Imperva (a WAF / bot detection system),
it will throw an hCaptcha challenge at you roughly every 11 minutes of
automated navigation. To work around this, the extension clears only the
Imperva tracking cookies (`reese84`, `incap_ses_*`, `nlbi_*`, etc.) every
9 minutes while keeping your login session alive (`JSESSIONID`). Imperva's
own JavaScript then re-fingerprints the real browser on the next page load
and issues fresh cookies with no CAPTCHA required, resetting the clock.

This worked reliably for the period I was testing it.

---

## Why it stopped working / current state

DVSA have been progressively hardening the site against automation. The main
events, as best I can piece together:

**December 2024 / January 2025** — DVSA deployed Imperva WAF and started
aggressively closing third-party booking accounts. They introduced new T&Cs
on 6 January 2025 targeting bot use, closed over 270 business accounts, and
issued hundreds of suspensions. This is when the hCaptcha challenges started
appearing and the Imperva cookie rotation became a problem.

**September 2025** — Bot traffic had grown so much that DVSA's system was
handling 50 million web requests a day through bot protection, up from around
10 million a year earlier, with spikes above 94 million. A National Audit
Office report noted that DVSA's anti-bot measures were being neutralised by
bot developers within a day of being deployed.

**31 March 2026** — Number of allowed booking changes reduced from 6 to 2.
This limits how many times a checker can reschedule on your behalf even if
it does find something.

**8 April / 12 May 2026** — The structural change that makes tools like this
much harder to use: only the learner named on the provisional licence can now
book, change, view or cancel a practical test. The separate ADI portal was
closed for car tests. Third-party access was cut off entirely.

**9 June 2026** — Further restriction: if you want to change test centre, you
can now only move to one of the three centres nearest to your home address.

I passed my test in April 2026, before the May 12 lockdown, so I never
got to see how the extension handled the post-April site changes. The
Imperva side of things will likely need work. The booking flow itself
(the button IDs, page structure, class names) may also have changed.

---

## Files

```
manifest.json    Extension config. Needs `cookies` permission for the
                 Imperva reset. No icons — loads as a plain text extension.

background.js    Service worker. Runs the Imperva cookie reset alarm every
                 9 minutes and sends Chrome notifications when a slot is
                 found or there's an error.

content.js       Runs on every DVSA page load. Detects which step of the
                 booking flow we're on and does the next action. Also
                 detects the Imperva captcha page and waits for you to
                 solve it before resuming.

popup.html       Extension popup. Black and white, monospace, nothing fancy.

popup.js         Popup logic. Polls storage every 2s, shows an Imperva
                 reset countdown bar, handles Start/Stop.
```

---

## Installation

1. Download or clone this repo
2. Open Chrome and go to `chrome://extensions/`
3. Turn on Developer mode (toggle top right)
4. Click Load unpacked and select this folder

---

## How to use it

1. Log in to `https://driverpracticaltest.dvsa.gov.uk/` manually in Chrome
2. Navigate to your View Booking page (where you can see your current slot)
3. Click the extension icon
4. Adjust the interval if you want (default 45s is fine, don't go below 20s)
5. Click Start

The extension will close the popup and begin cycling. Chrome notifications
will fire if a slot is found, if there's a captcha to solve, or if something
goes wrong.

If you get the Imperva captcha page, just tick the checkbox — the extension
detects when you've solved it and picks back up automatically.

---

## Known issues / things that need work

- **Imperva is the main problem.** The cookie-clearing approach worked when
  I was using it but Imperva updates their detection constantly. If they've
  changed the cookie names or added new fingerprinting methods since April
  2026 the reset may not be effective anymore. You'd need to check the
  Network tab on the DVSA site and compare the current Imperva cookie names
  against the list in `background.js`.

- **Time slot selector is untested on a real available date.** I built the
  auto-book logic (click date, pick time, Continue) based on the HTML structure
  I could see, but I only ever tested on my already-booked April 30 slot. The
  time slot class names might differ when the slot is actually bookable. The
  selectors in `waitForTimeSlots()` in content.js cast a wide net but may need
  adjusting. If you can inspect the HTML when a real slot is available, the
  selector list will need updating.

- **The May 2026 booking rule change** means the site now validates that the
  person logging in matches the licence holder. This was already the case in
  practice but may have introduced additional session checks that affect the
  navigation flow.

- **Two-change limit.** As of March 2026 you only get two date changes total.
  The extension doesn't track this. If you run it and it doesn't find anything
  for a while, you might burn both changes on the search flow before a slot
  ever appears. Worth checking the site to see if it starts counting searches
  as changes or only counts when you actually confirm a new booking.

---

## What I'd look at if I were continuing this

The most promising direction would be intercepting the XHR requests the page
makes when loading availability data, rather than navigating through the full
booking flow each cycle. If DVSA is fetching calendar data client-side (via
fetch/XHR), a content script can intercept those responses by overriding
`window.fetch` or `XMLHttpRequest` before the page scripts load, without
making any new requests itself. When I last checked the Network tab the
availability data was server-rendered, but this may have changed and is worth
looking at again.

The Imperva challenge is harder. The `reese84` token is generated by an
obfuscated JS challenge that runs in the real browser — you can't replicate it
outside a real browser context. The cookie reset approach exploits the fact
that Imperva's own re-fingerprinting JS treats a real browser (even one with
fresh cookies) as legitimate. Whether that still holds depends on whether
Imperva is now doing additional validation beyond the cookie.

---

## Legal note

The DVSA terms of service prohibit automated access to their booking system.
This was written for personal use to find an earlier slot for my own test,
not to bulk-buy or resell slots. Whether using something like this falls
under the T&Cs is a question worth thinking about. The commercial bot
services this was a reaction to were a different thing entirely.

---

## Licence

Do whatever you want with it. MIT.
