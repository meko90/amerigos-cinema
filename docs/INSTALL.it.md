# Guida di installazione (italiano)

Questa guida porta da zero a vedere i tuoi film sulla TV Samsung. Tempo stimato: 30–45 minuti la prima volta.

- [1. Requisiti](#1-requisiti)
- [2. Scaricare il progetto](#2-scaricare-il-progetto)
- [3. Avviare il server sul PC](#3-avviare-il-server-sul-pc)
- [4. Aggiungere film e serie TV](#4-aggiungere-film-e-serie-tv)
- [5. Preparare la TV (modalità sviluppatore)](#5-preparare-la-tv-modalità-sviluppatore)
- [6. Installare Tizen Studio](#6-installare-tizen-studio)
- [7. Installare l'app sulla TV](#7-installare-lapp-sulla-tv)
- [8. Autorizzare la TV](#8-autorizzare-la-tv)
- [9. Collegamento sul desktop](#9-collegamento-sul-desktop)
- [10. Uso quotidiano](#10-uso-quotidiano)
- [11. Aggiornare](#11-aggiornare)
- [12. Risoluzione dei problemi](#12-risoluzione-dei-problemi)
- [13. Sicurezza](#13-sicurezza)

---

## 1. Requisiti

| | Minimo | Consigliato |
|---|---|---|
| PC | Windows 10/11 64 bit | — |
| Node.js | 18 o successivo ([nodejs.org](https://nodejs.org), versione LTS) | 22 / 24 |
| Scheda video | qualsiasi (la ricodifica userà la CPU) | NVIDIA GTX 10xx o successiva (NVENC, HEVC 10 bit) |
| TV | Samsung Smart TV Tizen (2017 o successiva) | — |
| Rete | PC e TV sulla stessa rete | PC via cavo, TV in Wi-Fi 5 GHz o cavo |

Serve anche **.NET Framework 4** (già presente in Windows 10/11) per compilare il piccolo programma che cattura l'audio del PC.

> Nota sul modello di TV: le TV dal 2017 al 2022 (Tizen 3–6.5) si installano con un certificato di sviluppo Tizen, creato in automatico dallo script. Le TV dal 2023 (Tizen 7+) richiedono un certificato Samsung (vedi [6.3](#63-solo-tv-tizen-7-o-successive-certificato-samsung)).

## 2. Scaricare il progetto

- **Senza git:** sulla pagina GitHub premi **Code → Download ZIP** ed estrai la cartella, ad esempio in `C:\AmerigosCinema`.
- **Con git:**
  ```powershell
  git clone https://github.com/meko90/amerigos-cinema.git C:\AmerigosCinema
  ```

Evita cartelle con nomi molto lunghi; gli spazi nel percorso del progetto vanno bene.

## 3. Avviare il server sul PC

1. Apri la cartella `server` e fai doppio clic su **`start.bat`**.
2. Al primo avvio lo script:
   - scarica **ffmpeg** (circa 100 MB, da gyan.dev) in `server\bin\ffmpeg.exe`;
   - compila **`audiocap.exe`** (cattura dell'audio del PC) da `server\tools\audiocap.cs`;
   - crea `server\config.json` con le impostazioni predefinite.
3. Se Windows chiede di consentire l'accesso di rete a **Node.js**, consenti l'accesso alle **reti private**. Se la tua rete è impostata come "Pubblica", crea la regola a mano da PowerShell **come amministratore**:
   ```powershell
   New-NetFirewallRule -DisplayName "Amerigo's Cinema" -Direction Inbound -Protocol TCP -LocalPort 8484 -Action Allow -Profile Any
   ```
4. La finestra del server mostra gli indirizzi da usare, ad esempio:
   ```
   TV / browser:  http://192.168.1.20:8484/app/
   Amministrazione: http://localhost:8484/admin
   ```
   Lascia la finestra aperta (puoi ridurla a icona): se la chiudi il server si ferma.

## 4. Aggiungere film e serie TV

1. Sul PC apri **http://localhost:8484/admin**.
2. In **Librerie** premi **+ Cartella** sotto *Film* e scegli la cartella dei film; fai lo stesso per *Serie TV*.
3. Premi **Salva e scansiona**. La prima scansione analizza ogni file (pochi secondi ogni 100 file) e poi scarica trame e locandine in sottofondo (circa 1 secondo per titolo, Wikipedia limita la velocità).

Organizzazione consigliata dei file:

```
Film\
  Dunkirk (2017)\Dunkirk.2017.2160p.mkv
  Inception (2010).mkv
Serie TV\
  Breaking Bad\Season 01\Breaking.Bad.S01E01.mkv
  Breaking Bad\Stagione 2\Breaking Bad 2x01.mkv
```

- Gli episodi (`S01E02`, `1x02`) vengono riconosciuti anche se stanno nella cartella dei film.
- Se nella cartella c'è `poster.jpg`, `folder.jpg` o `fanart.jpg`, viene usata quella immagine invece di quella scaricata.
- Facoltativo: con una chiave gratuita [TMDB](https://www.themoviedb.org/settings/api) (campo *Metadati*) ottieni anche sfondi e voti.

Puoi già provare l'app dal browser del PC: **http://localhost:8484/app/** (frecce, Invio, Esc). Al primo accesso chiederà di essere autorizzata (vedi [8](#8-autorizzare-la-tv)).

## 5. Preparare la TV (modalità sviluppatore)

1. Accendi la TV e scopri l'**indirizzo IP del PC**: nella finestra del server (riga "TV / browser") o con `ipconfig` in PowerShell.
2. Sulla TV apri **App** (la schermata delle app, non un'app specifica).
3. Con il telecomando digita **1 2 3 4 5** (con i tasti numerici, o il tastierino a schermo del telecomando smart).
4. Nella finestra *Developer mode* imposta **On**, scrivi l'**IP del PC** in *Host PC IP*, premi **OK**.
5. **Spegni e riaccendi la TV** (spegnimento completo: tieni premuto il tasto di accensione finché compare il logo, oppure stacca la spina per 30 secondi).
6. Annota **IP** e **MAC Wi-Fi** della TV: *Impostazioni → Generali → Rete → Stato della rete → Impostazioni IP* (IP) e *Impostazioni → Supporto → Info su questa TV* (MAC).
7. Nella cartella del progetto copia **`tv.example.json`** in **`tv.json`** e inserisci i tuoi valori:
   ```json
   {
     "tvIp": "192.168.1.50",
     "tvMac": "AA:BB:CC:DD:EE:FF"
   }
   ```
   `tv.json` resta solo sul tuo PC (non viene pubblicato).

## 6. Installare Tizen Studio

Tizen Studio serve solo per firmare e installare l'app sulla TV.

### 6.1 Installazione

1. Scarica l'installer **CLI** per Windows da [download.tizen.org/sdk/Installer](https://download.tizen.org/sdk/Installer/) (cartella della versione più recente, file `web-cli_Tizen_Studio_<versione>_windows-64.exe`). È firmato da Samsung Electronics.
2. Eseguilo come amministratore e installalo in **`C:\tizen-studio`** (percorso esatto, senza spazi), con la cartella dati **`C:\tizen-studio-data`**. Da riga di comando:
   ```powershell
   Start-Process .\web-cli_Tizen_Studio_6.1_windows-64.exe -ArgumentList '--accept-license','C:\tizen-studio' -Verb RunAs -Wait
   ```
3. Verifica: `C:\tizen-studio\tools\ide\bin\tizen.bat version` deve rispondere `Tizen CLI ...`.

> Per le TV Tizen 3–6.5 non servono altri pacchetti.

### 6.2 Se il Package Manager di Tizen dà errori

Se il nome della tua cartella utente contiene spazi (es. `C:\Users\Mario Rossi`), il Package Manager di Tizen può fallire durante gli aggiornamenti e rovinare il Java incluso. In quel caso reinstalla dall'installer (passo 6.1) e **non** usare il Package Manager: per le TV Tizen < 7 non serve.

### 6.3 Solo TV Tizen 7 o successive: certificato Samsung

1. Installa i pacchetti *Certificate Manager* e *Samsung Certificate Extension* (Package Manager, oppure estraendo i pacchetti dal repository ufficiale come descritto in [AI_REBUILD.md](../AI_REBUILD.md#tizen-quirks)).
2. Collega la TV: `C:\tizen-studio\tools\sdb.exe connect <IP-TV>:26101`.
3. Apri il Certificate Manager (`certificate-manager.bat` nella cartella del progetto), premi **+**, scegli **Samsung → TV**, profilo `StreamBoxSamsung`, crea il certificato autore accedendo con il tuo account Samsung, poi il certificato distributore con privilegio **Public** e l'ID della TV (DUID: `sdb shell 0 getduid`).
4. Usa questo profilo al passo 7: `.\installa-tv.ps1 -Profile StreamBoxSamsung`.

## 7. Installare l'app sulla TV

Con la TV accesa, apri PowerShell nella cartella del progetto ed esegui:

```powershell
powershell -ExecutionPolicy Bypass -File .\installa-tv.ps1
```

Lo script:

1. al primo utilizzo crea un certificato autore Tizen locale e il profilo di firma `StreamBoxTizen` (password casuale salvata in `C:\tizen-studio-data\tizen-author`);
2. si collega alla TV (`sdb`, porta 26101);
3. crea il pacchetto `AmerigosCinema.wgt`, lo firma e lo installa;
4. avvia l'app sulla TV.

Alla fine trovi **Amerigo's Cinema** tra le app della TV.

## 8. Autorizzare la TV

Per sicurezza solo i dispositivi autorizzati possono vedere i tuoi contenuti.

1. Al primo avvio l'app sulla TV mostra un **codice di 4 cifre**. Sul PC compare anche un avviso di Windows.
2. Sul PC apri **http://localhost:8484/admin**, sezione **Dispositivi collegati**.
3. Controlla che il codice sia lo stesso della TV e premi **Autorizza**. La TV apre subito la home.

Da qui puoi anche **revocare** l'accesso a un dispositivo in qualsiasi momento.

## 9. Collegamento sul desktop

Crea un'icona che con un doppio clic avvia il server, prova a svegliare la TV e apre l'app. In PowerShell, dalla cartella del progetto:

```powershell
$root = (Get-Location).Path
$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut("$([Environment]::GetFolderPath('Desktop'))\Amerigo's Cinema.lnk")
$lnk.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$root\avvia.ps1`""
$lnk.WorkingDirectory = $root
$lnk.IconLocation = "$root\server\public\amerigo.ico,0"
$lnk.Save()
```

La TV viene svegliata con Wake-on-LAN se il modello lo supporta in Wi-Fi; altrimenti accendila con il telecomando.

## 10. Uso quotidiano

| Tasto | Navigazione | Durante la riproduzione |
|---|---|---|
| Frecce | muoversi | ◀ ▶ indietro/avanti (tieni premuto per accelerare) |
| OK | apri | pausa / conferma la posizione |
| ▲ | — | qualità (originale / leggera), audio e sottotitoli |
| ▼ | — | strategia di riproduzione (diretto / remux / GPU) |
| Indietro | indietro | esci (la posizione viene salvata) |
| ⏯ ⏩ ⏪ ⏭ | — | play/pausa, ±30 s, episodio successivo |

- **Continua a guardare**: la posizione viene salvata ogni 10 secondi, sul PC e sulla TV.
- **Episodi**: sui titoli di coda compare *Prossimo episodio*; se non scegli nulla parte da solo dopo 15 secondi (disattivabile in *Impostazioni*).
- **Desktop del PC**: scheda *Desktop del PC*. Con ▲ scegli la qualità e la modalità: *Fluida* (predefinita, lettore hardware, ritardo 1–2 s) o *Bassa latenza* (~0,3 s, utile per usare il mouse).
- **Impostazioni**: velocità Wi-Fi misurata, dimensione dei sottotitoli, episodio automatico, server.

## 11. Aggiornare

1. Scarica la nuova versione (o `git pull`) **mantenendo** `server\config.json`, `server\data\` e `tv.json`.
2. Riavvia il server (`start.bat` o l'icona sul desktop).
3. Con la TV accesa esegui di nuovo `installa-tv.ps1`.

## 12. Risoluzione dei problemi

| Problema | Soluzione |
|---|---|
| La TV non trova il server | Il server è avviato? Firewall (passo 3)? PC e TV sulla stessa rete? Inserisci l'indirizzo a mano: *IP-del-PC:8484*. |
| `sdb connect` fallisce | Developer mode attiva con l'IP corretto del PC? Hai riavviato la TV dopo averla attivata? La TV è accesa (non in standby)? |
| Installazione: errore **118012** | Problema di certificato. Su TV Tizen < 7 usa il profilo `StreamBoxTizen` (predefinito); su Tizen 7+ serve il profilo Samsung (6.3). |
| Il film si blocca / va in buffering | Il video arriva sempre in qualità originale. Premi ▲ e scegli *Leggera*; con *Originale* torni indietro. Controlla in *Impostazioni* la velocità Wi-Fi. Il registro `server\data\server.log` mostra tutto. |
| Nessuna locandina | Attendi la fine del download dei metadati (vedi il registro) o metti `poster.jpg` nella cartella del film. |
| Il desktop non parte | Il PC ha una GPU NVIDIA? Altrimenti nel pannello imposta *Encoder: CPU (x264)*. |
| La TV chiede di nuovo il codice | L'accesso è stato revocato o i dati del server sono stati cancellati: autorizzala di nuovo (passo 8). |

## 13. Sicurezza

- Solo i dispositivi autorizzati possono accedere; la chiave di ogni dispositivo è casuale e sul PC ne viene salvata solo l'impronta (SHA-256).
- Il pannello di amministrazione risponde solo dal PC stesso.
- A ogni trasmissione del desktop compare un avviso di Windows.
- Limiti: il traffico in rete locale non è cifrato; un programma già in esecuzione sul PC con i tuoi permessi può vedere i processi del server o catturare lo schermo per conto suo.
