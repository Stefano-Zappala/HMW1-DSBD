import os, sqlite3
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

# In Docker il percorso arriva da Compose; fuori da Docker uso questo valore predefinito.
DB=os.getenv("DATABASE_PATH","/data/users.db")
app=FastAPI(title="Users service")


def connect():
    # Apro il database SQLite e preparo le righe per leggerle anche usando i nomi delle colonne.
    os.makedirs(os.path.dirname(DB),exist_ok=True)
    c=sqlite3.connect(DB); 
    c.row_factory=sqlite3.Row;  #formattazione righe
    return c

@app.on_event("startup")
def init():
    # Creo la tabella al primo avvio, senza cancellare gli utenti già registrati.
    with connect() as c: c.execute("CREATE TABLE IF NOT EXISTS users(email TEXT PRIMARY KEY)")


# Questo modello descrive il JSON che accetto quando si registra un utente.
class User(BaseModel): email:str


@app.get("/health")
# conttrollo risposta container 
def health(): return {"status":"ok","service":"users"}



#POST==========================================================================================================
@app.post("/users",status_code=201)
def create_user(u:User):
    # Uniformo le email così maiuscole e minuscole non creano utenti distinti.
    email=u.email.strip().lower()
    if "@" not in email: raise HTTPException(422,"Email non valida inserisci @")
    try:
        # L'email è chiave primaria, quindi il database rifiuta i duplicati.
        with connect() as c: c.execute("INSERT INTO users VALUES (?)",(email,))
    except sqlite3.IntegrityError: raise HTTPException(409,"Utente già registrato")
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
    with connect() as c: row=c.execute("SELECT email FROM users WHERE email=?",(email.lower(),)).fetchone()
    if row is None: raise HTTPException(404,"Utente non trovato")
    return dict(row)


@app.delete("/users/{email}",status_code=204)
def delete_user(email:str):
    # La risposta 204 indica che la cancellazione è riuscita senza restituire un contenuto.
    with connect() as c: cur=c.execute("DELETE FROM users WHERE email=?",(email.lower(),))
    if cur.rowcount==0: raise HTTPException(404,"Utente non trovato")
