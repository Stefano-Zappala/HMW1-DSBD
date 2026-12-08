import os, sqlite3, time, uuid
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
import httpx #utilizzo per richieste con  market e users
import grpc #creazione canale solo per richieste sul portfolio
import portfolio_pb2 #classi portfolio.proto
import portfolio_pb2_grpc #client applyorders


DB=os.getenv("DATABASE_PATH","/data/orders.db")
USERS=os.getenv("USERS_URL","http://users:8000")
MARKET=os.getenv("MARKET_DATA_URL","http://market-data:8000") #li distinguo per nomi 
PORTFOLIO=os.getenv("PORTFOLIO_GRPC","portfolio:50051")    


app=FastAPI(title="Orders service")
def connect():
    # Apro il database degli ordini e rendo le righe leggibili per nome di colonna.
    os.makedirs(os.path.dirname(DB),exist_ok=True)
    c=sqlite3.connect(DB,timeout=10); 
    c.row_factory=sqlite3.Row; #formattazione righe
    return c


# Riprovo le richieste a users e market-data solo in caso di errori di rete.
def get_with_retry(client, url, attempts=3, timeout=4):
    for attempt in range(attempts):
        try:
            return client.get(url, timeout=timeout) #invio richiesta 
        except httpx.TransportError: #ritento
            if attempt == attempts - 1:
                raise
            time.sleep(0.2 * (2 ** attempt))


@app.on_event("startup")
def init():
    # Creo la tabella una sola volta;      order_id come chiave primaria 
    with connect() as c: c.execute("CREATE TABLE IF NOT EXISTS orders(order_id TEXT PRIMARY KEY,email TEXT,symbol TEXT,side TEXT,quantity INTEGER,status TEXT,message TEXT,price REAL,price_date TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP)")


class Order(BaseModel):
    # FastAPI valida il JSON ricevuto prima di chiamare la funzione.
    order_id:str|None=None;
    email:str; 
    symbol:str=Field(min_length=1,max_length=12)
    side:str=Field(pattern="^(BUY|SELL|buy|sell)$"); 
    quantity:int=Field(gt=0); #deve essere maggiore di zero
    

@app.get("/health")
def health(): return {"status":"ok","service":"orders"} #chek servizio



#POST==========================================================================================================
@app.post("/orders",status_code=201)
def create_order(o:Order):
    order_id=o.order_id or str(uuid.uuid4());  # Se il client non dà un ID, ne creo uno;
    email=o.email.lower(); 
    symbol=o.symbol.upper(); 
    side=o.side.upper()


    #CHECK ID
    with connect() as c: old=c.execute("SELECT * FROM orders WHERE order_id=?",(order_id,)).fetchone()
    # Lo stesso ID identifica sempre la stessa operazione, anche se arriva un payload diverso.
    if old:
        same_request = (old["email"], old["symbol"], old["side"], old["quantity"]) == (email, symbol, side, o.quantity)
        if not same_request:
            raise HTTPException(409,"order_id già usato con dati diversi")
        return dict(old)


    #CHECK USERS E QUOTE
    try:
        with httpx.Client() as h:
            user=get_with_retry(h,f"{USERS}/users/{email}")
            if user.status_code==404: raise HTTPException(404,"Utente non trovato")
            if user.status_code!=200: raise HTTPException(503,"Servizio utenti temporaneamente non disponibile")
            
            quote=get_with_retry(h,f"{MARKET}/prices/{symbol}/latest")
    except httpx.HTTPError: raise HTTPException(503,"Servizio dipendente non raggiungibile")
        
    if quote.status_code == 404:  raise HTTPException(409, "Prezzo non disponibile")
    if quote.status_code != 200:  raise HTTPException(503, "Servizio prezzi temporaneamente non disponibile")

    p = quote.json()  # Leggo il prezzo e la data dalla risposta.


    #INVIO ORDINE
    request=portfolio_pb2.ApplyOrderRequest(order_id=order_id,email=email,symbol=symbol,side=side,quantity=o.quantity,price=p["close"],price_date=p["price_date"])
    result=None

    for attempt in range(3):
        try:
            with grpc.insecure_channel(PORTFOLIO) as channel:
                stub=portfolio_pb2_grpc.PortfolioStub(channel) #costruzione cliente da proto
                result=stub.ApplyOrder(request,timeout=5)
            break

        except grpc.RpcError as e:
            if e.code() in (grpc.StatusCode.NOT_FOUND, grpc.StatusCode.INVALID_ARGUMENT):
                code=404 if e.code()==grpc.StatusCode.NOT_FOUND else 422
                raise HTTPException(code,e.details())
            if e.code()==grpc.StatusCode.ALREADY_EXISTS:
                raise HTTPException(409,e.details())
            if e.code() not in (grpc.StatusCode.UNAVAILABLE,grpc.StatusCode.DEADLINE_EXCEEDED) or attempt==2:
                raise HTTPException(503,f"Portfolio non raggiungibile ({e.code().name})")
            time.sleep(0.2 * (2 ** attempt))


    #SALVATAGGIO PREZZO,DATA 
    status="EXECUTED" if result.accepted else "REJECTED"
    with connect() as c:
        applied_price=result.applied_price if result.accepted else p["close"]
        applied_date=result.price_date if result.accepted else p["price_date"]
        #conservo dati in SQlite
        c.execute("INSERT OR IGNORE INTO orders(order_id,email,symbol,side,quantity,status,message,price,price_date) VALUES(?,?,?,?,?,?,?,?,?)",(order_id,email,symbol,side,o.quantity,status,result.message,applied_price,applied_date))
        row=c.execute("SELECT * FROM orders WHERE order_id=?",(order_id,)).fetchone()
    return dict(row) 


#GET==========================================================================================================


#CONSULTO ORDINE 
@app.get("/orders/{order_id}")
def get_order(order_id:str):
    # Restituisco un singolo ordine oppure 404 se l'ID non esiste.
    with connect() as c: row=c.execute("SELECT * FROM orders WHERE order_id=?",(order_id,)).fetchone()#controllo ordine 
    if row is None: raise HTTPException(404,"Ordine non trovato")
    return dict(row)

#RESTITUISCO TUTTI ORDINE UTENTE
@app.get("/users/{email}/orders")
def list_orders(email:str):
    #ordine dal piu recente 
    with connect() as c: rows=c.execute("SELECT * FROM orders WHERE email=? ORDER BY created_at DESC",(email.lower(),)).fetchall()
    return [dict(r) for r in rows]
