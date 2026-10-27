-- Alliance Colis — complementary product categories.
-- Idempotent and non-destructive: preserves the original nine categories.

INSERT INTO public.categories (id, name, slug, icon, active, sort_order)
VALUES
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000010', 'Beauté et Soins', 'beaute-soins', '✨', true, 100),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000011', 'Santé et Bien-être', 'sante-bien-etre', '🧘', true, 110),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000012', 'Maison et Décoration', 'maison-decoration', '🛋️', true, 120),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000013', 'Meubles et Literie', 'meubles-literie', '🛏️', true, 130),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000014', 'Bébé et Enfants', 'bebe-enfants', '🍼', true, 140),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000015', 'Automobile et Moto', 'automobile-moto', '🚗', true, 150),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000016', 'Sports et Loisirs', 'sports-loisirs', '⚽', true, 160),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000017', 'Jouets et Jeux', 'jouets-jeux', '🧸', true, 170),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000018', 'Livres et Papeterie', 'livres-papeterie', '📚', true, 180),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000019', 'Bijoux et Montres', 'bijoux-montres', '💎', true, 190),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000020', 'Produits artisanaux', 'produits-artisanaux', '🧺', true, 200),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000021', 'Produits locaux ivoiriens', 'produits-locaux-ivoiriens', '🇨🇮', true, 210)
ON CONFLICT (slug) DO UPDATE
SET name = EXCLUDED.name,
    icon = EXCLUDED.icon,
    active = EXCLUDED.active,
    sort_order = EXCLUDED.sort_order,
    updated_at = now();
