import os
import time

import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from .database import connect, snapshot
from .grpc_service import grpc_ready, start_grpc

USERS = os.getenv("USERS_URL", "http://users:8000")
app = FastAPI(title="Portfolio service")
app.add_event_handler("startup", start_grpc) #avvio grpc prendendolo dal file grpc_service.py

class Open(BaseModel):
    email: str


@app.get("/health")
def health():
    if not grpc_ready.is_set():
        raise HTTPException(503, "Server gRPC in avvio")

    return {"status": "ok", "service": "portfolio"}



#POST===============================================================================================
@app.post("/portfolios", status_code=201)
def open_portfolio(x: Open):
    email = x.email.lower() #formatta email in minuscolo

    try:
        with httpx.Client() as h: #verifica e creazione client http
            user = None
            for attempt in range(3):
                try:
                    user = h.get(f"{USERS}/users/{email}", timeout=3)
                    break
                except httpx.TransportError:
                    if attempt == 2:
                        raise
                    time.sleep(0.2 * (2 ** attempt))
    except httpx.HTTPError:
        raise HTTPException(503, "Servizio utenti non raggiungibile")

    if user.status_code == 404:
        raise HTTPException(404, "Utente non trovato")

    if user.status_code != 200:
        raise HTTPException(503, "Servizio utenti temporaneamente non disponibile")
    

    #controllo nuovo account 
    with connect() as c:
        c.execute(
            "INSERT OR IGNORE INTO portfolios VALUES (?, 10000)",
            (email,),
        )
        p, pos = snapshot(c, email)  #legge saldo e posizioni da database.py

    return {"email": email, "cash": p["cash"], "positions": pos}


#GET===============================================================================================
@app.get("/portfolios/{email}")
def get_portfolio(email: str):
    with connect() as c:
        p, pos = snapshot(c, email.lower())

    if p is None:
        raise HTTPException(404, "Portafoglio non trovato")

    return {"email": email.lower(), "cash": p["cash"], "positions": pos}