# Brisk

A lightweight, privacy-focused web browser built with Electron and Chromium.

Brisk uses Chromium to render web pages, while the browser interface and privacy features are built from scratch. It blocks ads and trackers, uses encrypted DNS, upgrades connections to HTTPS, blocks third-party cookies, and keeps device permissions disabled unless you explicitly allow them.

The interface follows a simple light, monochrome design to give it a different feel from browsers like Chrome.

All privacy protections are enabled by default, but you can change them whenever you want from the shield icon in the toolbar. The idea is simple: privacy settings should be easy to understand and control, not hidden away somewhere in the browser.


## Getting Started

Open PowerShell or Command Prompt in the project directory and run:

```bash
cd C:\Browser
npm install
npm start
```

The first installation downloads Electron and its Chromium binaries (around 200 MB), so it may take a few minutes. Once everything is installed, you can launch the browser using `npm start`.

## Features

### Privacy and Tracking Protection

**Ad and tracker blocking**

Brisk uses `@ghostery/adblocker-electron` with EasyList and EasyPrivacy filters to block ads and trackers automatically. The toolbar also displays how many requests have been blocked on the current page.

**Search engines**

Brisk provides four search engine options:

| Search engine | What it's useful for |
|---|---|
| SearXNG (default) | General-purpose search using results from multiple search engines |
| Marginalia | Finding blogs, essays, independent websites, and text-heavy content |
| DuckDuckGo | A reliable alternative for everyday searches |
| Google | The widest index, when nothing else finds it |

The selected search engine is saved, so you don't have to choose it every time you open the browser.

SearXNG and Marginalia are open-source and can also be self-hosted.

**Tracking parameter removal**

When you navigate to a URL, Brisk removes common tracking parameters such as `utm_*`, `fbclid`, `gclid`, `msclkid`, `igshid`, and others.

These parameters are often used to track where a visitor came from. Removing them usually doesn't affect the page itself.

### Network Privacy

The browser applies several protections to reduce the amount of information websites and network providers can collect.

| Protection | Purpose |
|---|---|
| HTTPS-only navigation | Tries to use secure connections for every website. If HTTPS isn't available, you can choose whether to continue using an insecure connection |
| Encrypted DNS | Uses DNS over HTTPS (Quad9 by default) so your ISP and local network cannot easily see the domains you're looking up through ordinary DNS |
| Third-party cookies blocked | Prevents embedded third-party services from using cookies to track you across websites |
| Referrer restrictions | Sends only the website's origin when navigating between different sites, instead of revealing the complete page URL |
| Global Privacy Control | Sends `Sec-GPC: 1` to communicate your preference against the sale or sharing of personal data |
| Client data removal | Removes Chromium's `X-Client-Data` header from Google requests |
| Client Hints restrictions | Removes high-entropy browser information, such as detailed device and OS information, while keeping commonly shared low-entropy hints |
| Network reporting disabled | Removes `NEL` and `Report-To` headers to limit network telemetry |
| WebRTC restrictions | Restricts WebRTC to the public network interface to reduce local IP address leaks |
| Background networking disabled | Disables features such as link click reporting and unnecessary background requests |
| Privacy Sandbox disabled | Turns off features such as Topics, FLEDGE, Attribution Reporting, and Shared Storage |

### Device and Local Privacy

- **Device permissions:** Location, camera, microphone, screen sharing, clipboard reading, Bluetooth, USB, MIDI, and other device permissions are denied by default. If a website requests access, a small indicator appears on the shield icon. You can review the request and grant permission to individual sites from there.
- **Private browsing:** Press `Ctrl+Shift+N` to open a private tab. Private tabs use a separate storage partition with their own cookies and website data. They aren't included in the reopen-closed-tabs list, and their data is cleared when the browser closes.
- **Download protection:** Executable files trigger a warning before being downloaded. The browser also asks where you want to save every download.
- **Browsing data:** You can clear browsing data whenever you want using `Ctrl+Shift+Del`. The browser also clears configured data when it exits.
- **Certificate validation:** Websites with invalid certificates are not silently accepted. This helps prevent situations where someone might be intercepting your connection.

### Browser Security

A key part of Brisk's design is treating every website as untrusted content.

To keep website code separate from the browser itself:

- Renderer processes run with sandboxing enabled.
- Websites don't get access to Node.js or the browser's preload scripts.
- Context isolation is enabled.
- Webview preferences are controlled by the main process rather than being trusted from page markup.
- Navigation is restricted to allowed URL schemes. Dangerous `javascript:` and top-level `data:` navigations are blocked.
- Local `file:` navigation is restricted to the new tab page.
- The browser's own interface runs with a Content Security Policy that doesn't allow inline scripts.
- Websites cannot open arbitrary browser windows.
- IPC messages are checked to make sure they come from the expected sender.
- Settings are validated in the main process before being saved or applied.

These checks help prevent a website or a modified settings file from gaining access to parts of the browser it shouldn't be able to control.

## Browsing Experience

Brisk includes the basic features you'd expect from a desktop browser:

- A custom new tab page with a clock, greeting, search box, and quick links.
- Multiple tabs with support for opening, closing, and switching between them.
- Middle-click to close a tab.
- An address bar that distinguishes between URLs and search queries.
- Back, forward, reload, stop, and home controls.
- Live page titles and favicons in the tab strip.
- Loading indicators for active tabs.
- Links using `target="_blank"` open in a new tab.
- A minimal light interface with rounded tabs and a floating page layout.
- Custom window controls integrated into the tab strip.
- **Screen & Tab Casting:** Cast the active tab, entire desktop screen, or browser window to Smart TVs, phones, tablets, or other computers across the local Wi-Fi with zero installation on the receiver. Features an embedded low-latency WebSocket/MJPEG stream server, instant QR code scanning, UPnP/DLNA and Google Cast discovery, and direct 1-click playback on DLNA Smart TVs.

## What's Not Implemented Yet

Some features have been left out to keep the initial version manageable.

- Browsing history.
- A downloads panel to view and manage downloaded files.
- Find-in-page.
- Page zoom controls.
- Drag-and-drop tab reordering.
- Additional per-site browsing containers.

These can be added in future iterations. Persistent storage, for example, could be handled using `electron-store` or another suitable storage solution.

### Private Browsing Configuration

The `PRIVATE_PARTITION` value must match between `main.js` and `renderer.js`.

The main process checks which partition a webview is allowed to use, while the renderer assigns the partition when creating a private tab.

If these values don't match, private tabs may accidentally use the regular persistent session instead.

### Ad Blocker and Request Listeners

Electron allows only one listener per `webRequest` event for each session. Registering another listener for the same event replaces the previous one.

This matters because the ad blocker already uses some of these events.

The current setup is:

| Event | Handler |
|---|---|
| `onBeforeRequest` | Ad blocker |
| `onHeadersReceived` | Ad blocker and our privacy pipeline |
| `onBeforeSendHeaders` | Our privacy pipeline |

The `onHeadersReceived` event needs special handling. Our `installHeaderPipeline()` function calls the blocker's existing handler first, then applies our own header modifications.

This allows both the ad blocker's CSP changes and our third-party cookie restrictions to work together.

There's also an important startup detail:

1. The session is configured with its privacy settings.
2. The ad blocker loads asynchronously and registers its listeners.
3. Once it finishes loading, `installHeaderPipeline()` is called again with the blocker instance.

This restores our header pipeline on top of the blocker's handler.

If the third-party cookie restrictions suddenly stop working, this is one of the first places to check.

Tracking parameter removal is handled separately in `renderer.js` because the ad blocker already owns the `onBeforeRequest` event.


With `WebContentsView`, tab management and positioning have to be handled from the main process, including manually updating the position and size of each view.

For now, `<webview>` keeps the implementation simpler. Moving to `WebContentsView` is something worth considering if the project grows further.

