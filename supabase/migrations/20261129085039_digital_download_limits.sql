BEGIN;

-- Les anciens produits reçoivent un quota de transition explicite. Les nouvelles
-- insertions doivent fournir leur quota, choisi par le vendeur.
ALTER TABLE public.digital_products
  ADD COLUMN IF NOT EXISTS download_limit integer;
UPDATE public.digital_products
SET download_limit = 5
WHERE download_limit IS NULL;
ALTER TABLE public.digital_products
  ALTER COLUMN download_limit SET NOT NULL,
  ALTER COLUMN download_limit DROP DEFAULT;
ALTER TABLE public.digital_products
  ADD CONSTRAINT digital_products_download_limit_positive_chk
  CHECK (download_limit > 0);

-- Chaque achat conserve le quota de son produit au moment de l’achat et son
-- compteur propre, sans partager la consommation avec d’autres acheteurs.
ALTER TABLE public.digital_purchases
  ADD COLUMN IF NOT EXISTS download_limit integer,
  ADD COLUMN IF NOT EXISTS downloads_used integer;
UPDATE public.digital_purchases AS purchase
SET download_limit = COALESCE(product.download_limit, 5),
    -- Le journal historique contenait aussi les demandes de liste de fichiers;
    -- il ne prouve donc pas qu’un téléchargement a réellement été servi.
    downloads_used = 0
FROM public.digital_products AS product
WHERE product.id = purchase.product_id
  AND (purchase.download_limit IS NULL OR purchase.downloads_used IS NULL);
ALTER TABLE public.digital_purchases
  ALTER COLUMN download_limit SET NOT NULL,
  ALTER COLUMN downloads_used SET NOT NULL,
  ALTER COLUMN downloads_used SET DEFAULT 0;
ALTER TABLE public.digital_purchases
  ADD CONSTRAINT digital_purchases_download_limit_positive_chk
    CHECK (download_limit > 0),
  ADD CONSTRAINT digital_purchases_downloads_used_nonnegative_chk
    CHECK (downloads_used >= 0);

CREATE OR REPLACE FUNCTION public.snapshot_digital_purchase_download_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_download_limit integer;
BEGIN
  SELECT product.download_limit
  INTO v_download_limit
  FROM public.digital_products AS product
  WHERE product.id = NEW.product_id;

  IF v_download_limit IS NULL OR v_download_limit < 1 THEN
    RAISE EXCEPTION 'DIGITAL_DOWNLOAD_LIMIT_NOT_CONFIGURED';
  END IF;

  NEW.download_limit := v_download_limit;
  NEW.downloads_used := 0;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS digital_purchase_download_limit_snapshot ON public.digital_purchases;
CREATE TRIGGER digital_purchase_download_limit_snapshot
BEFORE INSERT ON public.digital_purchases
FOR EACH ROW
EXECUTE FUNCTION public.snapshot_digital_purchase_download_limit();

-- Un verrou de ligne garantit que deux requêtes concurrentes ne peuvent pas
-- dépasser le quota d’un achat. Le journal et le compteur sont validés ensemble.
CREATE OR REPLACE FUNCTION public.claim_digital_download(
  p_purchase_id uuid,
  p_customer_id uuid,
  p_product_id uuid,
  p_file_id uuid,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_purchase public.digital_purchases%ROWTYPE;
BEGIN
  SELECT purchase.*
  INTO v_purchase
  FROM public.digital_purchases AS purchase
  WHERE purchase.id = p_purchase_id
    AND purchase.customer_id = p_customer_id
    AND purchase.product_id = p_product_id
    AND purchase.status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false, 'code', 'digital_purchase_required');
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.digital_purchase_files AS purchase_file
    WHERE purchase_file.purchase_id = p_purchase_id
      AND purchase_file.file_id = p_file_id
  ) THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false, 'code', 'digital_file_unavailable');
  END IF;

  IF v_purchase.downloads_used >= v_purchase.download_limit THEN
    RETURN pg_catalog.jsonb_build_object(
      'allowed', false,
      'code', 'download_limit_reached',
      'downloads_used', v_purchase.downloads_used,
      'download_limit', v_purchase.download_limit,
      'remaining_downloads', 0
    );
  END IF;

  UPDATE public.digital_purchases AS purchase
  SET downloads_used = purchase.downloads_used + 1
  WHERE purchase.id = p_purchase_id
  RETURNING purchase.* INTO v_purchase;

  INSERT INTO public.digital_download_logs(
    request_id, purchase_id, customer_id, product_id, file_id
  ) VALUES (
    p_request_id, p_purchase_id, p_customer_id, p_product_id, p_file_id
  );

  RETURN pg_catalog.jsonb_build_object(
    'allowed', true,
    'downloads_used', v_purchase.downloads_used,
    'download_limit', v_purchase.download_limit,
    'remaining_downloads', CASE WHEN v_purchase.download_limit > v_purchase.downloads_used THEN v_purchase.download_limit - v_purchase.downloads_used ELSE 0 END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_digital_download(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_digital_download(uuid, uuid, uuid, uuid, uuid) TO service_role;

-- Si Storage ne peut pas fournir le fichier après la réservation, annuler cette
-- réservation et retirer son journal pour ne pas pénaliser l’acheteur.
CREATE OR REPLACE FUNCTION public.release_digital_download(
  p_request_id uuid,
  p_customer_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_purchase_id uuid;
BEGIN
  SELECT log.purchase_id
  INTO v_purchase_id
  FROM public.digital_download_logs AS log
  WHERE log.request_id = p_request_id
    AND log.customer_id = p_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE public.digital_purchases AS purchase
  SET downloads_used = GREATEST(purchase.downloads_used - 1, 0)
  WHERE purchase.id = v_purchase_id
    AND purchase.customer_id = p_customer_id;

  DELETE FROM public.digital_download_logs AS log
  WHERE log.request_id = p_request_id
    AND log.customer_id = p_customer_id;

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.release_digital_download(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_digital_download(uuid, uuid) TO service_role;

-- Les achats numériques restent dans leur espace dédié, avec quota visible au client.
DROP FUNCTION IF EXISTS public.list_my_digital_purchase_history();
CREATE FUNCTION public.list_my_digital_purchase_history()
RETURNS TABLE(
  order_id uuid,
  order_status text,
  order_amount numeric,
  order_created_at timestamptz,
  paid_at timestamptz,
  purchase_id uuid,
  purchase_status text,
  product_id uuid,
  product_name text,
  payment_id uuid,
  payment_status public.payment_status,
  transaction_reference text,
  download_limit integer,
  downloads_used integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    order_row.id,
    order_row.status,
    order_row.total_amount,
    order_row.created_at,
    order_row.paid_at,
    purchase.id,
    purchase.status,
    item.product_id,
    item.product_name,
    payment.id,
    payment.status,
    payment.transaction_reference,
    purchase.download_limit,
    purchase.downloads_used
  FROM public.digital_orders AS order_row
  JOIN public.digital_order_items AS item ON item.order_id = order_row.id
  LEFT JOIN LATERAL (
    SELECT payment_row.*
    FROM public.payments AS payment_row
    WHERE payment_row.digital_order_id = order_row.id
    ORDER BY payment_row.created_at DESC, payment_row.id DESC
    LIMIT 1
  ) AS payment ON true
  LEFT JOIN public.digital_purchases AS purchase ON purchase.order_item_id = item.id
  WHERE order_row.customer_id = (SELECT auth.uid())
  ORDER BY order_row.created_at DESC
  LIMIT 100;
$$;
REVOKE ALL ON FUNCTION public.list_my_digital_purchase_history() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_digital_purchase_history() TO authenticated;

COMMIT;
