# IMPORT: fonte delle quotazioni e funzioni SQLite ============================

import math
from datetime import date, datetime, timedelta, timezone

import yfinance as yf

from .database import connect, save_records, save_sync_run


# DOWNLOAD: leggo e valido le quotazioni giornaliere da Yahoo Finance =========

def download_prices(symbol: str, start: date, end: date) -> list[tuple]:
    # Chiedo a Yahoo una candela al giorno e tengo i valori OHLC non rettificati.
    """Scarica barre giornaliere OHLCV; end è esclusiva secondo l'API yfinance."""
    try:
        history = yf.Ticker(symbol).history(
            start=start.isoformat(),
            end=end.isoformat(),
            interval="1d",
            auto_adjust=False,
            actions=False,
            raise_errors=True,
            timeout=15,
        )
    except Exception as exc:
        # Trasformo l'errore della libreria in un errore leggibile per le API.
        raise RuntimeError(f"Yahoo Finance non raggiungibile o ha rifiutato la richiesta: {exc}") from exc

    if history is None or history.empty:
        raise ValueError(f"Yahoo Finance non ha restituito prezzi per {symbol} nell'intervallo richiesto")

    # Converto ogni riga Pandas in una tupla che SQLite può salvare.
    records = []
    for timestamp, row in history.iterrows():
        try:
            values = [float(row[name]) for name in ("Open", "High", "Low", "Close")]
            volume_value = row.get("Volume", 0)
            volume = 0 if volume_value is None or not math.isfinite(float(volume_value)) else int(volume_value)
            # Scarto righe incomplete e controllo che massimo e minimo siano coerenti.
            if not all(math.isfinite(value) and value > 0 for value in values):
                continue
            opened, high, low, close = values
            if high < max(opened, close, low) or low > min(opened, close, high):
                continue
            records.append((symbol, timestamp.date().isoformat(), opened, high, low, close, volume))
        except (KeyError, TypeError, ValueError, OverflowError):
            continue

    if not records:
        raise ValueError(f"Yahoo Finance non ha restituito barre OHLCV valide per {symbol}")
    return records


# SINCRONIZZAZIONE: aggiorno ogni simbolo seguito e registro gli esiti =========

def refresh_watchlist():
    # Aggiorno una volta ciascun simbolo, anche se è seguito da più utenti.
    started_at = datetime.now(timezone.utc).isoformat()
    with connect() as c:
        symbols = [row["symbol"] for row in c.execute("SELECT DISTINCT symbol FROM watchlist ORDER BY symbol")]

    today = date.today()
    # La finestra di 10 giorni recupera anche sedute perse per weekend/festività o un precedente errore.
    start, end = today - timedelta(days=10), today + timedelta(days=1)
    details, succeeded = [], 0
    for symbol in symbols:
        # Un errore su un titolo non impedisce di aggiornare tutti gli altri.
        try:
            count = save_records(download_prices(symbol, start, end))
            details.append({"symbol": symbol, "status": "ok", "rows_saved": count})
            succeeded += 1
        except Exception as exc:
            details.append({"symbol": symbol, "status": "error", "error": str(exc)})

    status = "ok" if succeeded == len(symbols) else ("partial" if succeeded else "failed")
    return save_sync_run(started_at, status, len(symbols), succeeded, details)
