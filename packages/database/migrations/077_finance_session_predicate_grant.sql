-- PostgreSQL requires SELECT on columns used by a DELETE predicate.
-- No session token, CSRF value or other session data is granted to the writer.
GRANT SELECT(actor_id,role) ON app_session TO anvione_finance_writer;
