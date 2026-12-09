-- Fix GST invoice numbering after migration 004 left the SECURITY DEFINER
-- function with an empty search_path but unqualified table references.
-- The function remains tenant-counter based and idempotent for deployment.

CREATE OR REPLACE FUNCTION public.get_next_gst_invoice_number(cid text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_fy text;
  next_num integer;
  prefix text;
BEGIN
  -- Financial year: Apr-Mar.
  IF extract(month from current_date) >= 4 THEN
    v_fy := extract(year from current_date)::text || '-' || (extract(year from current_date) + 1)::text;
  ELSE
    v_fy := (extract(year from current_date) - 1)::text || '-' || extract(year from current_date)::text;
  END IF;

  -- SECURITY DEFINER has an empty search_path, so every relation is explicit.
  SELECT c.config->>'quotePrefix'
    INTO prefix
    FROM public.clients AS c
   WHERE c.id = cid;

  IF prefix IS NULL OR prefix = '' THEN
    prefix := upper(regexp_replace(cid, '[^a-zA-Z0-9]', '', 'g'));
  END IF;
  IF prefix = '' THEN prefix := 'JVUPVC'; END IF;

  INSERT INTO public.gst_invoice_counters AS counters (client_id, fy, last_number)
  VALUES (cid, v_fy, 1)
  ON CONFLICT (client_id, fy)
  DO UPDATE SET last_number = counters.last_number + 1
  RETURNING last_number INTO next_num;

  RETURN prefix || '/' || v_fy || '/' || lpad(next_num::text, 4, '0');
END;
$$;
