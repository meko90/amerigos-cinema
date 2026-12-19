# AI rebuild instructions — Amerigo's Cinema

> **Per le IA / For AI agents.** Questo file spiega a un'altra IA come ricreare il progetto **identico, senza modificare nulla**. È scritto in inglese per massima compatibilità.
> This file tells another AI agent how to recreate this project **byte-for-byte identical, without changing anything**.

---

## 0. Absolute rules

1. **Do not modify, improve, refactor, reformat, translate, rename or "fix" anything.** Not code, not comments, not UI strings (they are intentionally in Italian), not file names, not line endings, not version numbers (`1.4.1`).
2. **The files in this repository are the single source of truth.** This document explains them; it does not replace them. If anything here seems to contradict a file, the file wins.
3. **Success = every file matches `MANIFEST.sha256`.** A rebuild that "works" but differs by one byte is a failure.
4. Several odd-looking choices are deliberate workarounds for real hardware/firmware bugs (see [§6](#6-deliberate-quirks--do-not-fix)). Keep them.
5. Never add personal data to the repository (IP/MAC addresses, library paths, certificates, logs). Those live in git-ignored files (see [§8](#8-files-that-are-not-in-the-repository)).

## 1. How to rebuild

### Method A — preferred: copy the files verbatim

```powershell
git clone https://github.com/meko90/amerigos-cinema.git
cd amerigos-cinema
# verify (PowerShell)
Get-Content MANIFEST.sha256 | ForEach-Object {
  $h, $f = $_ -split '  ', 2
  if ((Get-FileHash $f -Algorithm SHA256).Hash.ToLower() -ne $h) { "DIFFERENT: $f" }
}
```
```bash
# verify (bash / Git Bash / Linux / macOS)
sha256sum -c MANIFEST.sha256
```

`.gitattributes` contains `* -text`, so git never rewrites line endings and hashes stay valid after cloning on any OS. If you download a ZIP instead, do not open/save files in an editor before verifying.

### Method B — only if you must write the files yourself

Reproduce **every file listed in `MANIFEST.sha256`, with exactly the same bytes**:

- text encoding UTF-8 **without BOM**, except the `*.ps1` scripts, which are UTF-8 **with BOM** (Windows PowerShell 5.1 needs it for accented characters);
- line endings **LF**, except `*.bat` and `*.ps1`, which use **CRLF**;
- binary files (`tizen/icon.png`, `server/public/amerigo.ico`, `server/public/favicon.png`) must be copied, not regenerated;
- every file ends exactly as in the original (check trailing newline).

Then run the verification above. Repeat until there are zero differences.

## 2. Target environment

| Component | Version used | Notes |
|---|---|---|
| Windows | 10 Pro 22H2 (19045) | Windows 11 also fine |
| Node.js | 24.12 (works ≥ 18) | **No npm dependencies at all** — only Node built-ins |
| ffmpeg | 6.0 / release "essentials" build from gyan.dev | needs `h264_nvenc`, `hevc_nvenc`, `ddagrab`, `zscale`, `tonemap`, `libx264`; downloaded by `server/tools/get-ffmpeg.ps1` into `server/bin/` (git-ignored) |
| .NET Framework | 4.x `csc.exe` | compiles `server/tools/audiocap.cs` → `server/bin/audiocap.exe` (git-ignored) |
| GPU | NVIDIA GTX 1080 (Pascal), driver 582 | NVENC H.264 + HEVC Main10 |
| Tizen Studio | 6.1 CLI, in `C:\tizen-studio`, data `C:\tizen-studio-data` | only for packaging/signing/installing the TV app |
| TV | Samsung UE55NU7093 (2018), Tizen 4.0, Chromium ~56 web engine | 4K HDR10/HDR10+, no Dolby Vision, no DTS/TrueHD decoding |

## 3. Repository map

| File | Role |
|---|---|
| `README.md` | Bilingual overview, features, architecture diagram |
| `docs/INSTALL.it.md`, `docs/INSTALL.en.md` | Step-by-step installation (same content, IT/EN) |
| `AI_REBUILD.md` | This file |
| `MANIFEST.sha256` | SHA-256 of every tracked file except itself (`sha256sum` format, sorted by path) |
| `LICENSE` | MIT |
| `.gitignore`, `.gitattributes` | Ignore local data/binaries; disable line-ending conversion |
| `tv.example.json` | Template for the local `tv.json` (`tvIp`, `tvMac`) |
| `avvia.ps1` | One-click launcher: starts server if needed, Wake-on-LAN to the TV, launches the TV app via `tizen run` (fallback: TV REST API on port 8001) |
| `installa-tv.ps1` | Creates the Tizen signing profile on first use (`StreamBoxTizen`, local author cert, random password), packages `tizen/` into `AmerigosCinema.wgt`, signs, installs via sdb, launches |
| `certificate-manager.bat` | Starts Tizen Certificate Manager through `java -jar` (its `.exe` does not start on the reference PC) |
| **Server** | |
| `server/server.js` | HTTP server on port 8484: routing, access control, home rows, image pre-warming, Windows notifications, WebSocket upgrade |
| `server/start.bat` | Downloads ffmpeg, compiles audiocap, runs `node server.js` in a restart loop |
| `server/lib/util.js` | Config defaults/merge (`config.json`), `JsonStore` (debounced JSON files in `data/`), logging to console + `data/server.log`, LAN addresses |
| `server/lib/ffmpeg.js` | ffmpeg path, job queue (3 concurrent), probe by parsing `ffmpeg -i` stderr (no ffprobe): codecs, HDR transfer, Dolby Vision profile, HDR10+ (showinfo on 2 frames), Atmos/DTS:X, chapters |
| `server/lib/library.js` | Folder walk, title/year/episode parsing, auto-grouping of episodes found in movie folders, collection-folder handling, metadata (TMDB if key, else Wikidata/Wikipedia + TVmaze, rate limited ~1 req/s with 429 back-off), library JSON |
| `server/lib/images.js` | Poster/backdrop/thumb generation (local image > TMDB > downloaded URL > video frame), JPEG 4:2:0 baseline, cache key includes source tag |
| `server/lib/stream.js` | Playback decision (direct / remux / transcode), audio track scoring, ffmpeg streaming (Matroska live for TV, fragmented MP4 for browsers), HTTP range file serving, WebVTT subtitles, speed test |
| `server/lib/desktop.js` | Desktop live: ddagrab + NVENC; "smooth" MPEG-TS over HTTP (AVPlay) and "low-latency" fMP4 over WebSocket (MSE); audio from audiocap with wall-clock timestamps |
| `server/lib/auth.js` | Device pairing (4-digit code, approve on PC), 256-bit tokens, only SHA-256 stored in `data/auth.json`, constant-time check, revoke |
| `server/lib/ws.js` | Minimal RFC 6455 WebSocket server |
| `server/public/admin.html` | Admin panel (localhost only): status, devices (approve/deny/revoke), libraries with folder picker, metadata, desktop settings |
| `server/public/amerigo.ico`, `favicon.png` | Icons |
| `server/tools/audiocap.cs` | WASAPI loopback capture → raw PCM on stdout, pads silence, prints `FORMAT <fmt> <rate> <ch>` on stderr |
| `server/tools/get-ffmpeg.ps1` | Downloads gyan.dev essentials build into `server/bin/` |
| **TV app (Tizen web app)** | |
| `tizen/config.xml` | Package `StrmBoxTV1`, app id `StrmBoxTV1.StreamBox`, version 1.4.1, `required_version="3.0"`, privileges internet / tv.inputdevice / network.public |
| `tizen/index.html` | Shell: AVPlay `<object>`, `<video>`, header, screen, player UI, layer, toast; loads `$WEBAPIS/webapis/webapis.js` |
| `tizen/css/app.css` | 1920×1080 10-foot UI (Netflix-like, crimson/gold), only transform/opacity animations |
| `tizen/js/core.js` | Utilities, `Api` (XHR, X-Token header, `withKey` for media URLs, remote log, bandwidth test), keys, manual lazy image loader, spatial navigation with transform-based scrolling, logo SVG |
| `tizen/js/player.js` | AVPlay / HTML5 backends, WebVTT renderer, badges, seek, audio/subtitle menu, progress saving, manual quality switch (original/light), next-episode card, Layer manager |
| `tizen/js/desktop.js` | Desktop live client: AVPlay MPEG-TS (smooth) and MSE WebSocket (low latency) |
| `tizen/js/screens.js` | App state and screens: home billboard + rows, library grid, movie and show pages, settings, pairing, connect/discovery |
| `tizen/js/main.js` | Startup, key dispatch, server discovery (subnet scan on port 8484), pairing hooks, version-change cleanup |
| `tizen/icon.png` | 512×423 app icon |

## 4. Architecture and protocols

```
TV app ──HTTP JSON (X-Token)──► server.js ──► library.js / stream.js / images.js
        ──HTTP media (?k=token)──► /file, /stream, /img, /sub, /desktop/live.ts
        ──WebSocket (?k=token)──► /ws/desktop (fMP4 fragments)
server.js ──spawn──► ffmpeg.exe, audiocap.exe, powershell (notifications)
```

### HTTP endpoints (port 8484)

| Access | Endpoint | Purpose |
|---|---|---|
| public | `GET /api/ping` | `{app:"streambox", name, version, auth:true}` — discovery |
| public | `GET /app/*` | TV app files (for browser testing) |
| public | `POST /api/pair/start` `{name}` → `{id, code}`; `GET /api/pair/status?id=` → `waiting/ok(token)/denied/expired` | Pairing |
| localhost only | `/admin`, `/api/config`, `/api/browse`, `/api/status`, `/api/pair/pending`, `/api/pair/approve`, `/api/pair/deny`, `/api/devices`, `/api/devices/revoke` | Admin panel |
| token | `GET /api/library` (ETag), `GET /api/home`, `GET/POST /api/progress`, `GET /api/item/:id` | Data |
| token | `GET /api/play/:id?client=tizen|browser&audio=&bw=&quality=original|light` | Playback decision |
| token | `GET /file/:id.ext` (ranges), `GET /stream/:id.mkv|ts|mp4?v=&a=&audio=&vb=&hdr=&t=`, `GET /sub/:id/:key.vtt`, `GET /img/:id?kind=&w=&v=` | Media |
| token | `GET /api/speedtest?mb=`, `POST /api/clientlog`, `POST /api/rescan` (also localhost), `GET /api/desktop` | Misc |
| token | `GET /desktop/live.ts?bitrate=&fps=`, WebSocket `/ws/desktop?bitrate=&fps=&k=` | Desktop live |

Token = header `X-Token` or query `k`. Missing/invalid → `401 {"error":"auth"}`; the TV app then shows the pairing screen.

### Playback decision (`stream.js → decide`)
- TV-supported video: h264, hevc, mpeg4, mpeg2video, vc1, vp8, vp9, wmv3, msmpeg4v3, mjpeg. Audio: aac, ac3, eac3, mp3, mp2, flac, pcm, vorbis, wma. Containers: matroska, mov/mp4, avi, mpegts, asf.
- Video is always copied (HDR untouched) unless the TV cannot decode it. `quality=light` (manual command only) → `hevc_nvenc` Main10 at min(50 % of network, 45 Mbps, 65 % of the file), floor 6 Mbps; not offered for files under 8 Mbps. Network = measured TV bandwidth (`bw`), default 80 Mbps.
- The re-encode keeps PQ/BT.2020 tags but loses mastering-display, MaxCLL/MaxFALL and HDR10+ metadata.
- Unsupported audio → E-AC-3 (768 kbps 5.1). Audio track choice: preferred languages (`ita, it, eng, en`), best score, commentary excluded.
- Modes: `direct` (file as-is), `remux` (video copy), `transcode`. TV streams use Matroska `-live 1`; on AVPlay error the client retries once with MPEG-TS.
- Quality never changes automatically: 2 rebuffers within 4 min, or one > 5 s, or playback time not advancing within 12 s after a start/seek → a toast suggests the light version (▲ menu). The choice lasts for the current title and the next episodes.

### Desktop live (`desktop.js`)
- Video: `ddagrab` → `h264_nvenc` (p3, ll/ull, CBR, GOP = fps). Audio: `audiocap.exe` → AAC 192 k.
- Sync: audio input `-use_wallclock_as_timestamps 1`, video `settb=1/1000000,setpts=RTCTIME-40000`, `-copyts`, `aresample=async=1000:min_hard_comp=0.03`; audio is discarded until ffmpeg prints `Stream mapping` (only 100 ms of silence is fed first). Measured offset ≈ ±30–50 ms.
- Smooth mode: one MPEG-TS session at a time; a new request replaces the previous one after a 400 ms pause.

## 5. Data model
- `server/config.json` (git-ignored, created on first start from defaults in `util.js`).
- `server/data/library.json` — `{files: {path: {size, mtime, added, probe}}, meta: {key: metadata}}`; probe format version `v: 2`.
- `server/data/progress.json` — `{id: {pos, dur, w, t}}`. `server/data/auth.json` — devices with token SHA-256. `server/data/cache/` — images, subtitles, downloaded posters. `server/data/server.log` — log (rotated at 5 MB).
- Item ids = first 12 hex chars of SHA-1 of a lowercase key (`movie:<path>`, `ep:<path>`, `show:...`).

## 6. Deliberate quirks — do not "fix"

- **TV web engine is Chromium ~56**: no `?.`, `??`, object spread, `flex gap`, `aspect-ratio`; client code is ES5-style with a few ES2015 features. Keep it that way.
- **`IntersectionObserver` is not used**: on the 2018 Tizen engine it never fires inside transformed rows, so posters never loaded. `Lazy.check()` measures rects manually (×`UI_SCALE`).
- **Scrolling uses `transform`**, and `Nav.reveal` divides rect values by `window.UI_SCALE` (the 1920×1080 UI is scaled to fit browser windows).
- **Desktop "smooth" mode uses AVPlay + MPEG-TS** because MSE live playback on Tizen 4 stutters and loses audio after a quality change; the MSE mode recreates the `<video>` element on every reconnect for the same reason.
- **`hevc_nvenc` requires `-b_ref_mode disabled`** on Pascal GPUs (otherwise "No capable devices found").
- **TV transcodes are Matroska, not MPEG-TS**: TS with `-ss` + copied audio produced streams whose video parameters players could not detect at start.
- **HDR→SDR (browser only)**: scale to 1080p *before* `zscale/tonemap`, otherwise it is slower than real time.
- **Images are forced to JPEG 4:2:0** (`format=yuvj420p`) and the cache file name ends with `_2.jpg`.
- **Signing**: the reference TV (Tizen 4) rejects packages signed with the 2025 Samsung certificate chain (`install failed[118012]`) but accepts the Tizen developer certificate (`StreamBoxTizen`). Tizen 7+ TVs need the Samsung profile.
- **The `.wgt` is renamed to `AmerigosCinema.wgt`** before `tizen install`: the generated name contains a space and an apostrophe, which makes installation fail.
- **Tizen CLI is always run with the working directory `C:\tizen-studio-data`** (path without spaces).
- **Wikipedia/Wikidata requests are throttled to ~1/s** with retry on HTTP 429, and failed lookups are not cached as "not found".
- **Episodes inside movie libraries are auto-grouped** into shows (regex on `SxxEyy` / `NxNN`) and assigned to the first "shows" library.
- **Folders named like collections** (`Saga`, `Collection`, `(2001-2021)`) are never used as a movie title.

<a id="tizen-quirks"></a>
### Tizen Studio notes
- Install with the CLI installer: `web-cli_Tizen_Studio_6.1_windows-64.exe --accept-license C:\tizen-studio` (needs elevation).
- When the Windows user path contains spaces, the Package Manager's self-update breaks the bundled JDK. For Tizen 7+ packages, extract them manually from the official repository instead: `https://download.tizen.org/sdk/tizenstudio/official/binary/certificate-manager-product_<ver>_windows-64.zip` (copy `data/*` into `C:\tizen-studio`) and `https://download.tizen.org/sdk/extensions/tizen-certificate-extension_<ver>.zip` → `cert-add-on_<ver>_windows-64.zip` (copy `data/tools/certificate-manager/*` and register the plugin jar in `configuration/org.eclipse.equinox.simpleconfigurator/bundles.info`). Verify SHA-256 against `pkg_list_windows-64`.

## 7. Build, run and verify (functional)

1. `server\start.bat` → downloads ffmpeg, compiles audiocap, starts the server. Log shows `Encoder: H.264 h264_nvenc, HEVC 10 bit hevc_nvenc, decodifica GPU sì` on an NVIDIA PC.
2. `curl http://<PC-IP>:8484/api/ping` → `"version":"1.4.1","auth":true`.
3. From another machine: `curl http://<PC-IP>:8484/api/library` → **401**; `/admin` → **403**.
4. Pairing: `POST /api/pair/start` → approve in `http://localhost:8484/admin` → `GET /api/pair/status?id=` returns the token once; `GET /api/library` with `X-Token` → 200; after revoke → 401.
5. `copy tv.example.json tv.json`, fill in, then `installa-tv.ps1` → `Tizen application is successfully installed`.
6. On the TV: pairing code → approve → home with posters; `server.log` shows `Immagini dopo 6 s: N caricate, 0 errori`.

## 8. Files that are not in the repository

Created locally and git-ignored — never commit them: `server/config.json`, `server/data/` (library, progress, **auth tokens**, cache, logs), `server/bin/*.exe`, `tv.json`, `*.wgt`, and everything under `C:\tizen-studio-data` (certificates and passwords) or `%USERPROFILE%\SamsungCertificate`.

## 9. Regenerating the manifest (maintainers only)

Only after an intentional change by the project owner:

```bash
git ls-files | grep -v '^MANIFEST.sha256$' | sort | xargs sha256sum > MANIFEST.sha256
```
