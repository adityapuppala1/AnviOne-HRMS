-- Keep privileged channels disabled until the operator supplies a credential.
-- The migration runner enables LOGIN only for explicitly configured passwords.
ALTER ROLE anvione_finance_operator NOLOGIN;
ALTER ROLE anvione_finance_reviewer NOLOGIN;
