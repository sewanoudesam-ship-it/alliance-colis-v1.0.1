# Admin Digital products

`POST /functions/v1/admin-digital-products`

- `{ "action": "list" }` liste les produits Digital, fichiers, aperçus et historique.
- `{ "action": "transition", "product_id": "...", "next_status": "published|rejected|suspended|archived", "reason": "..." }` applique une décision administrateur auditée.
- `{ "action": "restore", "product_id": "...", "reason": "..." }` restaure uniquement un produit archivé. Avec un fichier courant, il revient en `pending_review`; sinon il revient en `draft`.

La fonction exige un JWT appartenant à un profil actif avec le rôle `admin`. Les motifs sont obligatoires pour un rejet, une suspension ou un archivage.
