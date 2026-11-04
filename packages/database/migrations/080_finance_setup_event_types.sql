-- Preserve the existing event allowlist while adding the three setup events.
DO $$ DECLARE existing text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT existing FROM pg_constraint
 WHERE conrelid='public.outbox_event'::regclass AND conname='outbox_event_event_type_check';
 ALTER TABLE public.outbox_event DROP CONSTRAINT outbox_event_event_type_check;
 EXECUTE 'ALTER TABLE public.outbox_event ADD CONSTRAINT outbox_event_event_type_check CHECK (('
   ||existing||') OR event_type IN (''finance_accounting_config.created.v1'',''finance_account.created.v1'',''finance_period.created.v1''))';
END $$;
