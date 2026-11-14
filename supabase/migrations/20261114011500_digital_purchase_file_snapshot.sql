BEGIN;
CREATE OR REPLACE FUNCTION public.confirm_digital_feexpay_payment(p_payment_id uuid,p_reference text,p_amount numeric,p_callback_info text,p_provider_status text)
RETURNS TABLE(outcome text,current_status public.payment_status)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_payment public.payments; v_order public.digital_orders; v_item public.digital_order_items; v_shop public.shops; v_purchase_id uuid; v_rate numeric; v_platform_amount numeric; v_seller_amount numeric; v_entry_id uuid; v_wallet_id uuid;
BEGIN
 SELECT * INTO v_payment FROM public.payments WHERE id=p_payment_id FOR UPDATE;
 IF NOT FOUND OR v_payment.provider<>'feexpay' OR v_payment.digital_order_id IS NULL THEN RAISE EXCEPTION 'DIGITAL_PAYMENT_NOT_FOUND'; END IF;
 IF p_provider_status NOT IN ('SUCCESSFUL','SUCCESS','PAID') THEN RAISE EXCEPTION 'FEEXPAY_STATUS_NOT_SUCCESSFUL'; END IF;
 IF p_reference IS NULL OR pg_catalog.btrim(p_reference)='' OR p_amount IS NULL OR p_amount<=0 OR p_callback_info IS NULL THEN RAISE EXCEPTION 'FEEXPAY_PROVIDER_DATA_REQUIRED'; END IF;
 IF v_payment.transaction_reference IS DISTINCT FROM p_reference OR v_payment.amount IS DISTINCT FROM p_amount OR v_payment.digital_order_id::text IS DISTINCT FROM p_callback_info THEN RAISE EXCEPTION 'FEEXPAY_PROVIDER_DATA_MISMATCH'; END IF;
 IF v_payment.status='paid'::public.payment_status THEN RETURN QUERY SELECT 'already_confirmed'::text,v_payment.status; RETURN; END IF;
 SELECT * INTO v_order FROM public.digital_orders WHERE id=v_payment.digital_order_id FOR UPDATE;
 IF NOT FOUND OR v_order.customer_id<>v_payment.user_id THEN RAISE EXCEPTION 'DIGITAL_ORDER_NOT_FOUND'; END IF;
 IF v_order.status NOT IN ('pending_payment','payment_processing') THEN RAISE EXCEPTION 'DIGITAL_ORDER_NOT_PAYABLE_FOR_CONFIRMATION'; END IF;
 SELECT * INTO v_item FROM public.digital_order_items WHERE order_id=v_order.id LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'DIGITAL_ORDER_ITEM_NOT_FOUND'; END IF;
 SELECT * INTO v_shop FROM public.shops WHERE id=v_item.shop_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'DIGITAL_SHOP_NOT_FOUND'; END IF;
 UPDATE public.payments SET status='paid'::public.payment_status,paid_at=pg_catalog.now(),provider_response=COALESCE(provider_response,'{}'::jsonb)||pg_catalog.jsonb_build_object('provider','feexpay','reference',p_reference,'amount',p_amount,'callback_info',p_callback_info,'status',p_provider_status,'provider_status_verified',TRUE,'reconciled_by','feexpay_status_api'),updated_at=pg_catalog.now() WHERE id=v_payment.id AND status<>'paid'::public.payment_status;
 UPDATE public.digital_orders SET status='completed',paid_at=COALESCE(paid_at,pg_catalog.now()),delivered_at=COALESCE(delivered_at,pg_catalog.now()),completed_at=COALESCE(completed_at,pg_catalog.now()),payment_id=v_payment.id,updated_at=pg_catalog.now() WHERE id=v_order.id;
 INSERT INTO public.digital_purchases(order_item_id,customer_id,product_id,payment_id,status) VALUES(v_item.id,v_order.customer_id,v_item.product_id,v_payment.id,'active') ON CONFLICT(order_item_id) DO UPDATE SET payment_id=EXCLUDED.payment_id,status='active',revoked_at=NULL RETURNING id INTO v_purchase_id;
 INSERT INTO public.digital_purchase_files(purchase_id,file_id,original_file_name,mime_type,file_size_bytes,file_path)
 SELECT v_purchase_id,f.id,f.original_file_name,f.mime_type,f.file_size_bytes,f.file_path FROM public.digital_product_files f WHERE f.product_id=v_item.product_id AND f.is_current IS TRUE ON CONFLICT(purchase_id,file_id) DO NOTHING;
 v_rate:=COALESCE(v_shop.commission_rate,public.get_seller_commission_rate(COALESCE(v_shop.total_sales,0)));
 IF v_rate<0 OR v_rate>100 THEN RAISE EXCEPTION 'DIGITAL_COMMISSION_RATE_INVALID'; END IF;
 v_platform_amount:=pg_catalog.round(v_item.subtotal*v_rate/100,2); v_seller_amount:=v_item.subtotal-v_platform_amount;
 IF v_seller_amount<=0 OR v_platform_amount+v_seller_amount<>v_item.subtotal THEN RAISE EXCEPTION 'DIGITAL_FINANCIAL_SPLIT_INVALID'; END IF;
 INSERT INTO public.digital_financial_entries(order_item_id,seller_id,gross_amount,platform_amount,seller_amount,status,available_at) VALUES(v_item.id,v_item.seller_id,v_item.subtotal,v_platform_amount,v_seller_amount,'pending',pg_catalog.now()+interval '24 hours') ON CONFLICT(order_item_id) DO NOTHING RETURNING id INTO v_entry_id;
 IF v_entry_id IS NULL THEN SELECT id INTO v_entry_id FROM public.digital_financial_entries WHERE order_item_id=v_item.id; END IF;
 SELECT id INTO v_wallet_id FROM public.wallets WHERE user_id=v_item.seller_id AND wallet_type='seller' LIMIT 1 FOR UPDATE;
 IF v_wallet_id IS NOT NULL THEN INSERT INTO public.scheduled_wallet_payouts(wallet_id,payout_type,amount,available_at,reference_type,reference_id,description) VALUES(v_wallet_id,'seller',v_seller_amount,pg_catalog.now()+interval '24 hours','digital_order',v_order.id,pg_catalog.format('Règlement produit digital - montant net après commission de %s%%',v_rate)) ON CONFLICT(wallet_id,payout_type,reference_type,reference_id) DO NOTHING; END IF;
 RETURN QUERY SELECT 'confirmed'::text,'paid'::public.payment_status;
END; $$;
REVOKE ALL ON FUNCTION public.confirm_digital_feexpay_payment(uuid,text,numeric,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_digital_feexpay_payment(uuid,text,numeric,text,text) TO service_role;
COMMIT;
