-- Retire the unused table only after the API no longer queries it.
-- Never discard financial records or cascade into dependent objects.
DO $$
BEGIN
  IF to_regclass('public.domain_orders') IS NOT NULL THEN
    LOCK TABLE public.domain_orders IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public.domain_orders) THEN
      RAISE EXCEPTION 'Order history exists. Preserve it before retiring the table.';
    END IF;
    DROP TABLE public.domain_orders RESTRICT;
  END IF;
END
$$;
