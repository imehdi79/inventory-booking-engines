#!/bin/sh
# Runs once, inside the Linux postgres container, on first start of an empty volume.
set -eu

psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres <<SQL
CREATE ROLE app_owner LOGIN BYPASSRLS PASSWORD '${APP_OWNER_PASSWORD}';
CREATE ROLE app_rw   LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT PASSWORD '${APP_RW_PASSWORD}';
CREATE ROLE app_jobs LOGIN BYPASSRLS PASSWORD '${APP_JOBS_PASSWORD}';
CREATE DATABASE inventory OWNER app_owner;
CREATE DATABASE booking OWNER app_owner;
SQL

for db in inventory booking; do
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$db" <<SQL
REVOKE ALL ON DATABASE $db FROM PUBLIC;
GRANT CONNECT ON DATABASE $db TO app_owner, app_rw, app_jobs;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO app_rw, app_jobs;
SQL
done
