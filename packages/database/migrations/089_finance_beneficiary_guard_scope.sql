DO $$ DECLARE definition text; needle text; BEGIN
 SELECT pg_get_functiondef('finance_beneficiary_guard()'::regprocedure) INTO definition;
 needle:='IF TG_TABLE_NAME=''finance_beneficiary_proposal'' AND TG_OP=''UPDATE'' AND OLD.state<>''pending'' THEN RAISE EXCEPTION USING ERRCODE=''23514'',MESSAGE=''Beneficiary history is immutable''; END IF;';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'Expected beneficiary guard unavailable'; END IF;
 EXECUTE replace(definition,needle,'IF TG_TABLE_NAME=''finance_beneficiary_proposal'' THEN IF TG_OP=''UPDATE'' THEN IF OLD.state<>''pending'' THEN RAISE EXCEPTION USING ERRCODE=''23514'',MESSAGE=''Beneficiary history is immutable''; END IF; END IF; END IF;');
END $$;
