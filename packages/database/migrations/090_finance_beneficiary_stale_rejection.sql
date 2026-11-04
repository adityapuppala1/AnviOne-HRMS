-- A superseded proposal can still be independently rejected without mutating its party.
DO $$ DECLARE definition text; needle text; BEGIN
 SELECT pg_get_functiondef('finance_review_beneficiary(uuid,integer,boolean,text)'::regprocedure) INTO definition;
 needle:='IF p.expected_version IS NOT NULL THEN';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'Expected beneficiary version guard unavailable'; END IF;
 EXECUTE replace(definition,needle,'IF p_approve AND p.expected_version IS NOT NULL THEN');
END $$;
