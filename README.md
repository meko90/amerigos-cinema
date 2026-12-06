# Amerigo's Cinema

**Il tuo cinema di casa, dal PC Windows alla TV Samsung.** · **Your home cinema, from your Windows PC to your Samsung TV.**

🇮🇹 [Guida di installazione in italiano](docs/INSTALL.it.md) · 🇬🇧 [Installation guide in English](docs/INSTALL.en.md) · 🤖 [Istruzioni per ricreare il progetto / AI rebuild instructions](AI_REBUILD.md)

---

## 🇮🇹 Cos'è

Un'alternativa leggera a Plex, fatta di due parti:

- **Server per Windows** (Node.js, nessuna dipendenza npm): indicizza le cartelle di film e serie TV, scarica trame e locandine, e invia i video alla TV scegliendo ogni volta la strategia migliore.
- **App per TV Samsung Tizen** (web app): interfaccia in stile Netflix, velocissima perché tutto il lavoro pesante lo fa il PC.

### Cosa fa

- **Film e serie TV** con locandine e trame in italiano (Wikipedia / TVmaze, senza chiavi; TMDB facoltativo). Gli episodi vengono riconosciuti dai nomi dei file (`S01E02`, `1x02`) e ordinati, anche se sono nella cartella dei film.
- **Qualità massima senza buffering**: prima di ogni visione il PC analizza il file (4K, HDR10, HDR10+, HLG, Dolby Vision, Dolby Atmos, DTS:X) e la velocità Wi-Fi della TV, poi decide:
  - *diretto* — il file va alla TV così com'è;
  - *remux* — video originale, audio non supportato (DTS, TrueHD) convertito in Dolby Digital Plus 5.1;
  - *ottimizzato* — se il file è troppo pesante per la Wi-Fi, la GPU NVIDIA lo ricodifica in HEVC 10 bit **mantenendo 4K e HDR**.
  Se durante la visione la TV va in buffering, il PC passa da solo a un flusso più leggero dallo stesso punto.
- **Badge in stile Netflix** a inizio visione (4K ULTRA HD · HDR10 · DOLBY ATMOS), "Continua a guardare" al secondo, episodio successivo automatico sui titoli di coda.
- **Desktop del PC sulla TV** a 60 fps con audio sincronizzato (cattura hardware con Desktop Duplication + NVENC).
- **Sicurezza**: solo i dispositivi autorizzati dal PC (abbinamento con codice) possono vedere film e desktop; avviso di Windows a ogni trasmissione del desktop.
- **Avvio con un doppio clic**: accende il server, prova a svegliare la TV e apre l'app.

### Come funziona

```
 PC Windows                                                     TV Samsung (Tizen)
 ┌────────────────────────────────────────────┐   Wi-Fi/LAN    ┌──────────────────────────┐
 │ server.js (Node.js, porta 8484)            │ ◄────────────► │ App web (HTML/JS)        │
 │  ├ library.js  scansione + metadati        │  JSON + chiave │  ├ interfaccia Netflix   │
 │  ├ stream.js   strategia diretto/remux/GPU │  video HTTP    │  ├ AVPlay (lettore HW)   │
 │  ├ desktop.js  ddagrab + NVENC + audiocap  │  MPEG-TS/MKV   │  └ adattamento alla rete │
 │  ├ auth.js     abbinamento dispositivi     │                └──────────────────────────┘
 │  └ ffmpeg.exe  (scaricato al primo avvio)  │
 └────────────────────────────────────────────┘
```

Il server usa `ffmpeg` per analizzare i file, generare le immagini, convertire l'audio e ricodificare con la GPU; un piccolo programma C# (`audiocap.exe`, WASAPI loopback) cattura l'audio del PC per il desktop. L'app sulla TV si limita a disegnare l'interfaccia e a riprodurre con il lettore hardware Samsung.

**Testato su:** Windows 10, NVIDIA GTX 1080, Samsung UE55NU7093 (2018, Tizen 4.0).

---

## 🇬🇧 What it is

A lightweight Plex alternative in two parts:

- **Windows server** (Node.js, no npm dependencies): indexes your movie and TV folders, fetches plots and posters, and streams to the TV choosing the best strategy every time.
- **Samsung Tizen TV app** (web app): a Netflix-style interface that stays fast because the PC does all the heavy lifting.

### Features

- **Movies and TV shows** with posters and plots (Wikipedia / TVmaze, no API key; TMDB optional). Episodes are detected from file names (`S01E02`, `1x02`) and sorted, even inside the movies folder.
- **Best quality, no buffering**: before playback the PC analyses the file (4K, HDR10, HDR10+, HLG, Dolby Vision, Dolby Atmos, DTS:X) and the TV's Wi-Fi speed, then picks:
  - *direct* — the file goes to the TV untouched;
  - *remux* — original video, unsupported audio (DTS, TrueHD) converted to Dolby Digital Plus 5.1;
  - *optimized* — if the file is too heavy for the Wi-Fi, the NVIDIA GPU re-encodes it to 10-bit HEVC **keeping 4K and HDR**.
  If the TV starts buffering, the PC switches to a lighter stream from the same position.
- **Netflix-style badges** at the start (4K ULTRA HD · HDR10 · DOLBY ATMOS), precise "Continue watching", automatic next episode on the end credits.
- **PC desktop on the TV** at 60 fps with synchronized audio (Desktop Duplication + NVENC).
- **Security**: only devices approved on the PC (pairing code) can watch movies or the desktop; Windows notification whenever the desktop is streamed.
- **One double-click start**: launches the server, tries to wake the TV and opens the app.

### How it works

See the diagram above. The server relies on `ffmpeg` for probing, thumbnails, audio conversion and GPU encoding; a small C# helper (`audiocap.exe`, WASAPI loopback) captures the PC audio for desktop streaming. The TV app only draws the UI and plays video through Samsung's hardware player (AVPlay).

**Tested on:** Windows 10, NVIDIA GTX 1080, Samsung UE55NU7093 (2018, Tizen 4.0).

---

## Struttura · Layout

| Percorso / Path | Contenuto / Content |
|---|---|
| `server/` | Server Node.js (`server.js`, `lib/`, pannello `public/admin.html`, `tools/audiocap.cs`, `tools/get-ffmpeg.ps1`, `start.bat`) |
| `tizen/` | App TV Tizen (`config.xml`, `index.html`, `css/`, `js/`, `icon.png`) |
| `installa-tv.ps1` | Crea, firma e installa l'app sulla TV · Builds, signs and installs the TV app |
| `avvia.ps1` | Avvio con un doppio clic · One-click launcher |
| `tv.example.json` | Modello per `tv.json` (IP e MAC della TV) · Template for `tv.json` (TV IP and MAC) |
| `certificate-manager.bat` | Apre il Tizen Certificate Manager (solo TV Tizen 7+) · Opens Tizen Certificate Manager (Tizen 7+ TVs only) |

## Licenza · License

Codice del progetto: [MIT](LICENSE). `ffmpeg` non è incluso: viene scaricato al primo avvio da [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) ed è distribuito con la propria licenza (GPL). Samsung, Tizen, Netflix, Plex, Dolby e i relativi marchi appartengono ai rispettivi proprietari; questo progetto non è affiliato a nessuno di loro.

Project code: [MIT](LICENSE). `ffmpeg` is not bundled: it is downloaded on first start from [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) under its own license (GPL). Samsung, Tizen, Netflix, Plex, Dolby and related marks belong to their owners; this project is not affiliated with any of them.
