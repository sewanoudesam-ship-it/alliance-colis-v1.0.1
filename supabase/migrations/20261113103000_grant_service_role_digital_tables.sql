begin;

-- Digital catalog: Edge Functions use service_role only after validating the
-- authenticated user and product ownership. Client grants and RLS remain
-- unchanged; this only restores the server-side table contract.
grant all privileges on table
  public.digital_products,
  public.digital_product_files,
  public.digital_previews,
  public.digital_product_slugs,
  public.digital_orders,
  public.digital_order_items,
  public.digital_purchases,
  public.digital_download_logs,
  public.digital_financial_entries,
  public.digital_payout_schedule,
  public.digital_product_status_audit
  to service_role;

commit;
