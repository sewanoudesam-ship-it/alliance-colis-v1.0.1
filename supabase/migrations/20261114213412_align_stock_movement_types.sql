BEGIN;

ALTER TABLE public.stock_movements
  DROP CONSTRAINT IF EXISTS stock_movements_movement_type_check;

ALTER TABLE public.stock_movements
  ADD CONSTRAINT stock_movements_movement_type_check
  CHECK (
    movement_type = ANY (
      ARRAY[
        'increase'::text,
        'restock'::text,
        'seller_adjustment'::text,
        'reservation'::text,
        'release'::text,
        'sale'::text,
        'cancel'::text
      ]
    )
  );

COMMIT;
