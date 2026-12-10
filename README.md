![Driving Test Slot Checker banner](assets/readme/banner.png)

# Driving Test Slot Checker

![Language: JavaScript](https://img.shields.io/badge/Language-JavaScript-28323F?style=flat-square) ![Platform: Chrome](https://img.shields.io/badge/Platform-Chrome-28323F?style=flat-square) ![Version: 3.0](https://img.shields.io/badge/Version-3.0-28323F?style=flat-square) ![Status: Archived](https://img.shields.io/badge/Status-Archived-28323F?style=flat-square)

An archived Chrome extension that automated the search for an earlier practical driving test date. It is published as a study of browser workflow automation and is no longer maintained.

[Current DVSA booking rules](https://www.gov.uk/guidance/changes-to-driving-test-booking-rules-in-2026)

> [!WARNING]
> **Do not use this extension on the live booking service.** The Driver and Vehicle Standards Agency (DVSA) states that [bots and automated searching break its terms and conditions](https://content.govdelivery.com/accounts/UKDVSA/bulletins/4185b34). To change a test date, follow the [official GOV.UK guidance](https://www.gov.uk/guidance/changes-to-driving-test-booking-rules-in-2026).

## Overview

The extension was written for personal use, to find an earlier date for one existing booking. It performed the same steps as a person: open the booking, request the earliest dates, read the calendar and repeat. It was never intended for reselling or reserving tests for others.

Development ended in April 2026. The booking rules have since changed. Learners may change a booking only twice, must manage it themselves, and may move it only to one of their three nearest test centres. The [official guidance](https://www.gov.uk/guidance/changes-to-driving-test-booking-rules-in-2026) describes the current rules.

The code remains available because it demonstrates a useful technique: controlling a process that spans several web pages, where each page load removes the script's memory.

## Features

- **Page recognition** that identifies the current step from the content of the page.
- **Calendar reading** that finds available dates and compares them with the existing booking.
- **Two modes:** notify only, or select the first available time and leave the final confirmation to the user.
- **Desktop notifications** for available dates, errors, security checks and inactivity.
- **Session awareness** that stops the process when the user is signed out.
- **Local operation,** with no external server or data collection.

## Screenshots

The extension window in its idle state:

<img src="assets/readme/popup.png" alt="Extension window with status, start and stop buttons, and settings" width="340">

## How it works

```mermaid
stateDiagram-v2
    [*] --> ViewBooking: User selects Start
    ViewBooking --> SearchPreference: Open the date change page
    SearchPreference --> Calendar: Request the earliest dates
    Calendar --> Waiting: No earlier date
    Waiting --> ViewBooking: Interval ends
    Calendar --> Notify: Earlier date, notify-only mode
    Calendar --> SelectTime: Earlier date, selection mode
    SelectTime --> Calendar: Date no longer available
    SelectTime --> Notify: Time selected
    Notify --> [*]: User completes the booking
```

Each page load starts a new copy of the script with no memory of the previous page. The extension therefore stores its progress in the browser and determines the current step again on every page.

## Code walkthrough

```mermaid
flowchart LR
    P[popup.js<br/>settings and status] <--> S[(chrome.storage)]
    C[content.js<br/>reads each page] <--> S
    B[background.js<br/>timers and notifications] <--> S
    P -->|start and stop| B
    C -->|date found, error| B
```

| File | Responsibility |
| --- | --- |
| `manifest.json` | Declares permissions and limits the extension to one website |
| `content.js` | Identifies the page, reads the calendar and performs the next step |
| `background.js` | Runs timers, shows notifications and manages the browser session |
| `popup.html`, `popup.js` | Provide the controls, settings and status display |

**The page itself reveals the current step.** Each step has an element that appears nowhere else, so a simple check is sufficient:

```javascript
if (document.querySelector('#date-time-change'))           return 'view_booking';
if (document.querySelector('#test-choice-earliest'))       return 'search_pref';
if (document.querySelector('table.BookingCalendar-dates')) return 'calendar';
return 'unknown';
```

**Dates are filtered, then sorted.** Unavailable dates and the existing booking are removed. The remaining dates are arranged from earliest to latest, and an optional setting discards any date after the current booking.

**Content that loads later is handled by polling.** Selecting a date loads the available times without a new page. The script checks for them every 300 milliseconds and stops after 12 seconds, which prevents it from waiting indefinitely.

**A watchdog detects inactivity.** A five-minute alarm compares the time of the last update with the current time and notifies the user if progress has stopped.

**Session handling.** The background script also cleared the website's bot-protection cookies at intervals to reduce security checks. This is recorded for transparency. It is one of the reasons the extension should not be used, and it is not recommended as a technique.

## Getting started

The extension can be loaded to examine its interface and structure. It should not be started on the live service.

### Requirements

- Google Chrome or another Chromium browser

### Load the extension for study

1. Clone or download the repository.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Select **Load unpacked** and choose the project folder.
4. Open the extension to view its settings.

Suggested reading order: `manifest.json`, `content.js`, `background.js`, then `popup.js`.

## Testing

The repository does not include automated tests. During development, the extension was checked manually against a single personal booking. The time selection step was not verified with a genuinely available date.

## Limitations

- **Automated searching breaks the terms of the service** and may lead to action against the user's booking.
- **The code is unmaintained.** The page structure has not been checked since April 2026.
- **It depends on exact page elements,** so any change to the website can stop it from working.
- **It does not track the limit of two booking changes.**

## Credits and licence

Created by Ibrahim Amro. Not affiliated with or endorsed by the DVSA. Released under the MIT licence.

## More projects

| Project | Summary | Technology |
| --- | --- | --- |
| [ArduLab 3D](https://ia582.brighton.domains/ardulab/) (live site) | Virtual Arduino laboratory that runs in the browser | JavaScript, three.js |
| [Observatory](https://github.com/Ibrahim-Amro/Observatory-Browser-Privacy-Lab) | Interactive lesson on what websites can observe | JavaScript, PHP |
| [Pre-Shipment](https://github.com/Ibrahim-Amro/pre-shipment-prototype) | Workspace for user acceptance testing | JavaScript, Node.js |
| [Auto Reject Cookies](https://github.com/Ibrahim-Amro/Additional-Cookies-Auto-Reject) | Browser extension that declines optional cookies | JavaScript |
| [Contactless ATM Simulator](https://github.com/Ibrahim-Amro/Contactless_ATM_Simulator_Group_project) | Desktop ATM with NFC card sign-in | Java, JavaFX, MySQL |
| [NFC Card Reader](https://github.com/Ibrahim-Amro/APK_NFC_Reader) | Android companion app for the ATM | Java, Android |
| [AI Gmail](https://github.com/Ibrahim-Amro/AI-Integrated-in-Gmail-Pfizer-Hackathon-2026) | Inbox triage and follow-up dashboard | Python, Streamlit |
| [Driving Test Slot Checker](https://github.com/Ibrahim-Amro/UK-Driving-Test-Finder) | Archived study in browser automation | JavaScript |
| [Employee Time Tracker](https://github.com/Ibrahim-Amro/Hours-counting-Sample) | Clock-in application with printed receipts | Python, Tkinter |
| [Store Inventory](https://github.com/Ibrahim-Amro/Store-Inventory) | Stock management application | Java, JavaFX, MySQL |

---

**Ibrahim Amro** · BSc (Hons) Computer Science with Artificial Intelligence, University of Brighton · [GitHub](https://github.com/Ibrahim-Amro) · [LinkedIn](https://www.linkedin.com/in/ibrahimamro/)
