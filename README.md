# HMW1-DSBD - Paper Trading

Benvenuto! Questo progetto, realizzato per il primo homework di **Distributed Systems and Big Data**, simula una piattaforma per seguire titoli azionari e provare acquisti e vendite utilizzando quotazioni reali di Yahoo Finance.

Ogni nuovo portafoglio parte da **10.000 USD simulati**. Puoi creare una watchlist, consultare le quotazioni giornaliere e lo storico OHLCV, inserire ordini e controllare saldo, posizioni ed esiti dalla dashboard. Le operazioni utilizzano esclusivamente capitale simulato.

## Avvio rapido

Servono **Docker con Docker Compose** e una connessione Internet per scaricare le immagini, le dipendenze e le quotazioni. Su Windows, avvia Docker Desktop prima di procedere.

Apri un terminale ed esegui:

```shell
git clone https://github.com/Stefano-Zappala/HMW1-DSBD.git
cd HMW1-DSBD
docker compose up --build -d
```

Se hai già scaricato il progetto, apri il terminale nella sua cartella ed esegui soltanto l'ultimo comando. Il primo avvio può richiedere qualche minuto.

Quando i servizi sono pronti, apri la **[dashboard su http://localhost:8080](http://localhost:8080)**.

Puoi controllare lo stato con `docker compose ps` e seguire i log con `docker compose logs -f`.

## I primi passi nella dashboard

1. **Collega un account:** inserisci un'email e premi **Collega**. Se necessario, vengono creati l'utente e il suo portafoglio; un portafoglio già esistente mantiene il saldo precedente.
2. **Segui un titolo:** entra in **Mercato** e aggiungi un simbolo, per esempio `AAPL`, oppure usa i pulsanti **Segui**. Verrà importato lo storico recente degli ultimi 30 giorni di calendario.
3. **Consulta lo storico:** premi **Storico prezzi**, inserisci il simbolo in **Titolo da consultare** e scegli **Mostra storico**. La tabella mostra data, apertura, massimo, minimo, chiusura e volume delle quotazioni salvate. Puoi aprirla anche con **Storico** accanto a un titolo della watchlist.
4. **Prova un ordine:** in **Nuovo ordine**, scegli acquisto o vendita, indica simbolo e quantità e conferma. Il sistema utilizza l'ultima chiusura disponibile e controlla saldo o titoli posseduti.
5. **Controlla il risultato:** **Panoramica** mostra saldo e posizioni; **Storico ordini** raccoglie gli esiti delle operazioni.

Sono disponibili anche **Database**, per consultare i dati restituiti dai servizi, e **Tracciamento**, per vedere le richieste e le risposte osservate dal browser e il flusso previsto delle operazioni.

Le quotazioni vengono aggiornate automaticamente dal lunedì al venerdì alle **22:15, ora di Roma**. Il pulsante **Aggiorna prezzi** permette di richiedere subito un aggiornamento. Lo storico mostra i dati già importati: se un titolo non ha quotazioni, aggiungilo prima alla watchlist.

## Come è fatta la parte web

Il frontend è sviluppato in **HTML, CSS e JavaScript**. Il container `web` utilizza **Nginx** per servire la dashboard e inoltrare le richieste alle API dei backend.

| File in `frontend/` | Cosa contiene |
| --- | --- |
| `index.html` | Struttura della pagina, menu, moduli e tabelle delle diverse sezioni. |
| `app.js` | Chiamate HTTP alle API, gestione delle interazioni e aggiornamento dei dati visualizzati. |
| `styles.css` e `light-theme.css` | Layout adattabile alle dimensioni dello schermo, colori e stile dei componenti. |
| `trace.css` | Stile della sezione Tracciamento. |
| `nginx.conf` | Configurazione del server web e dei proxy `/api/users`, `/api/market`, `/api/portfolio` e `/api/orders`. |
| `Dockerfile` | Preparazione dell'immagine Nginx con i file del frontend. |

Il percorso di una richiesta della dashboard è:

```text
Browser → Nginx su localhost:8080 → API HTTP del servizio richiesto
```

Il browser scambia dati JSON tramite HTTP. Il collegamento gRPC tra Orders e Portfolio è gestito internamente dai backend.

## Servizi e documentazione delle API

I quattro backend sono sviluppati in Python con FastAPI, ciascuno con un database SQLite e un volume Docker dedicati.

| Servizio | Responsabilità | Documentazione interattiva |
| --- | --- | --- |
| Users | Registrazione, consultazione ed eliminazione degli utenti. | [localhost:8001/docs](http://localhost:8001/docs) |
| Market-data | Watchlist, raccolta e consultazione delle quotazioni OHLCV. | [localhost:8002/docs](http://localhost:8002/docs) |
| Portfolio | Apertura dei portafogli, saldo, posizioni e applicazione degli ordini. | [localhost:8003/docs](http://localhost:8003/docs) |
| Orders | Elaborazione degli ordini e registrazione degli esiti. | [localhost:8004/docs](http://localhost:8004/docs) |

Le pagine `/docs` consentono di leggere e provare le API. Ogni backend espone inoltre `/health` per il controllo del servizio.

## Arresto e aggiornamenti

Per fermare l'applicazione, dalla cartella del progetto esegui:

```shell
docker compose down
```

I dati restano nei volumi Docker e vengono riutilizzati all'avvio successivo. Dopo una modifica al codice, ricostruisci i container con:

```shell
docker compose up --build -d
```

Se il browser continua a mostrare la pagina precedente, ricaricala con **Ctrl + Maiusc + R**.
