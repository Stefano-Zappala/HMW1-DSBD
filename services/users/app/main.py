import psycopg
from psycopg.rows import dict_row

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel


app=FastAPI(title="Users service")


def connect():
    return psycopg.connect(row_factory=dict_row, connect_timeout=2)

@app.on_event("startup")
def init():
    # Creo la tabella al primo avvio, senza cancellare gli utenti già registrati.
    with connect() as c:
        # Una replica alla volta crea la tabella. Il lock termina con la transazione.
        c.execute("SELECT pg_advisory_xact_lock(1)")
        c.execute("CREATE TABLE IF NOT EXISTS users(email TEXT PRIMARY KEY)")


# Questo modello descrive il JSON che accetto quando si registra un utente.
class User(BaseModel): email:str


@app.get("/health")
def health():
    return {"status": "ok", "service": "users"}


@app.get("/ready")
def ready():
    # Una tabella vuota è valida. Controllo l'accesso senza leggere le email.
    try:
        with connect() as c:
            c.execute("SELECT 1 FROM users LIMIT 1")
    except psycopg.Error:
        raise HTTPException(503, "Database Users non disponibile")
    return {"status": "ready", "service": "users"}


#POST==========================================================================================================
@app.post("/users",status_code=201)
def create_user(u:User):
    # Uniformo le email così maiuscole e minuscole non creano utenti distinti.
    email=u.email.strip().lower()
    if "@" not in email: raise HTTPException(422,"Email non valida inserisci @")
    try:
        # L'email è chiave primaria, quindi il database rifiuta i duplicati.
        with connect() as c: c.execute("INSERT INTO users (email) VALUES (%s)",(email,))
    except psycopg.errors.UniqueViolation: raise HTTPException(409,"Utente già registrato")
    return {"email":email}



#GET==========================================================================================================
@app.get("/users")
def list_users():
    # Elenco in sola lettura usato dalla sezione Database.
    with connect() as c:
        rows = c.execute("SELECT email FROM users ORDER BY email").fetchall()
    return [dict(row) for row in rows]

@app.get("/users/{email}")
def get_user(email:str):
    # Restituisco 404 se l'utente cercato non è registrato.
    with connect() as c: row=c.execute("SELECT email FROM users WHERE email = %s",(email.lower(),)).fetchone()
    if row is None: raise HTTPException(404,"Utente non trovato")
    return dict(row)


@app.delete("/users/{email}",status_code=204)
def delete_user(email:str):
    # La risposta 204 indica che la cancellazione è riuscita senza restituire un contenuto.
    with connect() as c: cur=c.execute("DELETE FROM users WHERE email = %s",(email.lower(),))
    if cur.rowcount==0: raise HTTPException(404,"Utente non trovato")
