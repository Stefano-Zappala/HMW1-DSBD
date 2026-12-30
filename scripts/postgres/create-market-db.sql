\set ON_ERROR_STOP on
\getenv market_password MARKET_DB_PASSWORD

CREATE ROLE market_app LOGIN PASSWORD :'market_password';

CREATE DATABASE market_db OWNER market_app;
REVOKE CONNECT ON DATABASE market_db FROM PUBLIC;
