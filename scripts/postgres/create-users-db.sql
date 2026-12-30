\set ON_ERROR_STOP on
\getenv users_password USERS_DB_PASSWORD

CREATE ROLE users_app LOGIN PASSWORD :'users_password';

CREATE DATABASE users_db OWNER users_app;
REVOKE CONNECT ON DATABASE users_db FROM PUBLIC;
