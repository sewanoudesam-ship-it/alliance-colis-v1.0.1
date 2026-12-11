# Migrations SQL archivées

`20261210140000_professional_delivery_transfer_flow.sql` est conservée ici à titre d’historique, mais ne fait plus partie des migrations exécutables par Supabase CLI.

Ce script combine des changements du flux de transfert avec une modification financière attribuant 100 % des frais de livraison au coursier remplaçant. Cette règle financière n’est pas autorisée dans le périmètre actuel. Les opérations nécessaires au transfert sont désormais portées par la migration ciblée `20261210234500_automatic_transfer_dispatch_offers.sql`; les fonctions QR et de remise déjà déployées restent inchangées.

Ne pas déplacer ce fichier vers `supabase/migrations` ni l’appliquer en production sans une autorisation financière explicite et une revue dédiée.
