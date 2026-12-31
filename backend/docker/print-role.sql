-- Local Compose bootstrap. Production roles are provisioned by the DBA.
\set ON_ERROR_STOP on
\getenv print_password CLINIC_PRINT_PASSWORD
SELECT 'CREATE ROLE clinic_print LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE '
       'NOINHERIT NOBYPASSRLS PASSWORD ' || quote_literal(:'print_password')
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname='clinic_print')
\gexec
