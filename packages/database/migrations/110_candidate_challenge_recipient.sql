-- Migration 110 (originally 086): Return candidate recipient metadata from candidate_begin_with_recipient for Graph email delivery

CREATE OR REPLACE FUNCTION candidate_begin_with_recipient(
  p_hash text,
  p_challenge uuid,
  p_code_hash text,
  p_cipher text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.candidate_case%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.candidate_case WHERE invitation_hash = p_hash FOR UPDATE;
  IF NOT FOUND
     OR c.state = 'cancelled'
     OR c.invitation_consumed_at IS NOT NULL
     OR c.invitation_expires_at <= now()
     OR c.otp_sent_at > now() - interval '60 seconds'
     OR (c.otp_window > now() - interval '1 hour' AND c.otp_count >= 5) THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  UPDATE public.candidate_case
  SET otp_sent_at = now(),
      otp_count = CASE WHEN otp_window > now() - interval '1 hour' THEN otp_count + 1 ELSE 1 END,
      otp_window = CASE WHEN otp_window > now() - interval '1 hour' THEN otp_window ELSE now() END
  WHERE id = c.id;

  DELETE FROM public.candidate_challenge WHERE candidate_id = c.id;
  INSERT INTO public.candidate_challenge
  VALUES (p_challenge, c.id, c.invitation_generation, p_code_hash, 0, now() + interval '10 minutes');

  INSERT INTO public.candidate_delivery_preview
  VALUES (c.id, 'code', p_cipher, now() + interval '10 minutes')
  ON CONFLICT (candidate_id, kind) DO UPDATE
    SET ciphertext = excluded.ciphertext,
        expires_at = excluded.expires_at;

  RETURN jsonb_build_object('ok', true, 'name', c.name, 'email', c.email);
END $$;

ALTER FUNCTION candidate_begin_with_recipient(text, uuid, text, text) OWNER TO anvione_candidate_auth;
REVOKE ALL ON FUNCTION candidate_begin_with_recipient(text, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION candidate_begin_with_recipient(text, uuid, text, text) TO anvione_candidate;
