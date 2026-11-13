# Digital upload init

`POST /functions/v1/digital-upload-init`

Body : `product_id`, `file_name`, `mime_type`, `file_size_bytes`.

La fonction vérifie le vendeur propriétaire du produit, son statut `draft` ou `pending_review`, le type MIME et la limite de 50 MiB. Elle retourne une URL d’upload Storage signée vers le bucket privé `digital-files`. Le navigateur ne reçoit jamais la clé service.
