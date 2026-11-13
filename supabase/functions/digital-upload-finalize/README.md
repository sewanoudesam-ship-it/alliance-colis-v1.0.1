# Digital upload finalize

`POST /functions/v1/digital-upload-finalize`

Body : `product_id`, `path`, `original_file_name`, `mime_type`, `declared_size_bytes`, `sha256` optionnel.

La fonction retélécharge le fichier depuis le bucket privé, vérifie le chemin, la taille, la signature PDF et l’empreinte SHA-256, puis écrit les métadonnées. Pour un PDF de deux pages ou plus, elle génère un PDF privé contenant exactement les pages 1 et 2 dans `digital-previews`.
