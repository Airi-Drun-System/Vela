# Vela 0.3 feature update

The public source base remains e26063a (Windows/Android release 0.1.27); the local 0.2 source improvement is commit 8325743. Preview 0.3.0 is a separate identity and does not alter the existing CI release numbering.

## What changed

- Real workspace rail: Chats, People, Voice, Settings. People search uses existing user snapshots and can open an existing authorized direct chat/profile. Voice view lists active rooms only from chats already visible to the signed-in user. Joining reuses the current WebRTC room code; no imaginary Discord servers or new backend categories.
- Per-chat details with profile/mute/pin/voice actions. Media, files, voices and links are extracted from the already loaded authorized message documents. No extra network scraping, arbitrary user-data queries or invented history. The details pane indicates the loaded count; explicit more-history action uses the original authorized query in increments of 60, capped at 600 loaded messages. Photos/video posters are local-safe image thumbnails; file/audio rows navigate to the original message.
- User+chat+message scoped bookmarks: local IDs only, up to 500 per account, not server-side pinned messages. Can add/remove from context menu, open chat-specific list and navigate to loaded message. Older bookmarks remain listed until history loads or explicitly removed. Ctrl+I for chat info, Ctrl+Shift+B for bookmarks, Ctrl+K/Ctrl+F retained. Focus trap and Esc for details.
- Account-scoped mute/pin preferences; global legacy lists are not silently copied between accounts. Existing Firestore schema/security rules untouched. No upload/release action from this source task.
- Separate packaged preview and live-test identities at 0.3. Real-account test shows a clear consent screen before initialization; no outbound request is allowed until user confirms. Separate userData/appId, no autoupdates, closes normally. Live backend credentials are entered only in existing Vela login, never stored in repo. Normal Android/Windows production boot remains real Vela and does not use preview/test identities.

## Local QA

- npm test: original lib/shape tests, upgrade helpers, 9326 sound assertions, 674 local media/link/bookmark assertions.
- Real desktop Electron offline fixture: 25 checks (including People/Voice view, photo/file/link browsing, book-mark add/display/jump/remove, chat/filter/search/draft/audio/privacy), zero external attempts.
- Real production source routed through original in-memory mock Firebase: 15 checks, zero network requests. Real-account test entry gate before consent: all five conditions true, zero network requests.
- Responsive desktop 1366/1120 and mobile 390/320 visual QA; final actual UI captures dist/preview-people03.png and dist/preview-media03.png.
- Android web staging: generated www contains exact built bundle SHA, 10 Onest fonts and existing frames; Android source patch copies the 3 sound WAVs into res/raw. Full APK signing, installation and real server/call testing were not run locally.
- Local build configurations exclude normal release publication. Existing public workflow triggers automatic releases on main: Windows v0.1.<run number>, Android prerelease tag if signing secret is configured. Source commit intentionally does not modify that workflow.

## Reproduce

npm ci
npm test
npm run test:preview
npm run test:production-fixture
npm run test:live-gate
npm run build:preview03
npm run build:live-test03

Launch `dist/preview-03/win-unpacked/Vela 03 Preview.exe` (strict offline) or `dist/live-test-03/win-unpacked/Vela 03 Live Test.exe` (real-account candidate, only explicit user consent allows network). Keep the full output directory. Neither replaces the installed Vela. Real account/server, cross-device calls, Android APK runtime and production release still require verification.
