# Edge Functions — Alliance Colis V1

Les secrets de paiement restent exclusivement côté serveur Supabase et ne doivent jamais être placés dans le frontend, Git ou une migration.

## Fonctions actuellement déployées en production

| Fonction | Statut | Rôle |
| --- | --- | --- |
| `automatic-order-fulfillment` | Active | Traitement normal du fulfillment après confirmation serveur |
| `send-web-push` | Active | Envoi des notifications push natives |
| `reject-kyc-and-notify` | Active | Refus KYC ou produit avec email obligatoire avant mise à jour du statut |
| `send-kyc-status-email` | Active | Worker idempotent de la file email KYC via Resend |

## Emails automatiques des nouveaux dossiers KYC

La migration `20261011152000_add_kyc_email_queue.sql` réutilise `notification_logs` avec
`channel = 'email'`. Un changement de statut de `kyc_cases` crée d'abord la notification
interne et une ligne email `pending`, dans la même transaction. Le worker
`send-kyc-status-email` traite ensuite la file par lots de 10, verrouille chaque ligne,
utilise une clé d'idempotence Resend et réessaie jusqu'à cinq fois avant de marquer l'envoi
en échec. Un problème Resend ne peut donc pas annuler une décision KYC déjà enregistrée.

Le worker accepte un secret serveur dédié `KYC_EMAIL_WORKER_TOKEN` pour la planification
et un JWT d'administrateur pour les tests contrôlés. Les clés anon, publishable et
`service_role` ne sont pas des autorisations valides pour appeler l'endpoint. Le secret
du worker ne doit jamais être placé dans le frontend, Git ou une migration. La
planification doit être configurée avec ce secret conservé dans le gestionnaire de
secrets du projet.

Le job Supabase `alliance-kyc-email-worker` est actif avec la cadence `*/5 * * * *`.
Il appelle `send-kyc-status-email` via `pg_net`; l'URL et le secret serveur du worker
doivent être conservés dans Supabase Vault sous des noms dédiés, par exemple
`alliance_cron_project_url` et `alliance_kyc_email_worker_token`. La réservation des lignes est réalisée par la RPC
`claim_pending_kyc_email_logs`, avec `FOR UPDATE SKIP LOCKED`, afin d'empêcher deux
exécutions concurrentes de traiter le même email.

## Refus KYC — email obligatoire

L’administration doit utiliser `reject-kyc-and-notify` pour refuser un dossier KYC ou un
produit. Pour un KYC, la fonction cible directement `profiles.email`. Pour un produit,
elle suit `products.shop_id → shops.owner_id → profiles.email` et persiste la note dans
`products.rejection_reason`. Dans les deux cas, elle exige un JWT valide, vérifie le
rôle `admin`, exige une note non vide, envoie le message via Resend depuis
`contact@alliancecolis.com`, puis seulement après succès passe l’élément à `rejected`.
En cas d’échec de configuration ou d’envoi email, l’élément reste `pending` et le
frontend affiche une erreur ; aucun rejet silencieux n’est accepté.

Secrets obligatoires dans les secrets Supabase du projet production :

- `RESEND_API_KEY` : clé serveur Resend, jamais exposée au frontend ;
- `RESEND_FROM_EMAIL` : doit être `contact@alliancecolis.com` (ou omis, car cette valeur
  est la valeur par défaut de la fonction).

Le domaine `alliancecolis.com` et l’adresse `contact@alliancecolis.com` doivent être
vérifiés dans Resend avant tout test réel. Les deux secrets ont été configurés dans
Supabase production le 10 octobre 2026 ; leurs valeurs restent confidentielles et ne
figurent ni dans Git ni dans le frontend.

## Déclencheurs Web Push et fulfillment

Les appels internes déclenchés par la base n'utilisent pas `service_role` dans les
définitions de triggers. Les fonctions `send-web-push` et
`automatic-order-fulfillment` vérifient respectivement les secrets Edge Functions
`ALLIANCE_WEB_PUSH_TRIGGER_TOKEN` et `ALLIANCE_FULFILLMENT_TRIGGER_TOKEN` via l'en-tête
`x-trigger-token`.

Les mêmes valeurs sont conservées dans Vault sous les noms
`alliance_web_push_trigger_token` et `alliance_fulfillment_trigger_token`. Les wrappers
SQL `trigger_send_web_push` et `trigger_automatic_order_fulfillment` lisent Vault au
runtime et envoient le payload via `net.http_post`. Les valeurs ne doivent apparaître
ni dans Git, ni dans une migration, ni dans la définition d'un trigger.

## Paiement V1 — FeexPay

Le frontend appelle la fonction suivante pour créer ou réutiliser une facture :

```text
feexpay-create-payment
```

Cette fonction doit :

1. vérifier l’utilisateur authentifié ;
2. vérifier que la commande appartient à cet utilisateur ;
3. relire le montant depuis `orders` ;
4. créer ou réutiliser un paiement `pending` dans `payments` ;
5. appeler FeexPay uniquement depuis le serveur ;
6. enregistrer la référence fournisseur sans exposer de secret ;
7. retourner uniquement l’état, la référence FeexPay et l’identifiant interne nécessaires au frontend.

La confirmation du paiement est traitée par `feexpay-webhook`, endpoint serveur idempotent. L’URL à déclarer dans le tableau de bord FeexPay est `https://cyhegnomrlzdbeepfnia.supabase.co/functions/v1/feexpay-webhook`. FeexPay envoie un POST JSON contenant notamment `reference`, `amount`, `status`, `callback_info` et `env`. Le webhook relit le statut réel auprès de FeexPay avant toute confirmation ; le retour navigateur ne doit jamais être considéré comme une preuve de paiement.

Chaque callback est dédupliqué par `event_key = feexpay:<reference>:<status>`. Un retry identique réutilise la ligne existante et ne recrée ni confirmation, ni fulfillment, ni livraison. Les statuts inconnus sont conservés non traités et retournent `422` afin de permettre un diagnostic et un retry après correction du contrat fournisseur.

## Secrets

Configurer uniquement les secrets FeexPay nécessaires dans les secrets Supabase du projet production. Ne jamais les écrire dans :

- le frontend ;
- `.env` versionné ;
- une migration ;
- un log ;
- un rapport ;
- GitHub.

## Déploiement contrôlé

Avant tout déploiement d’une fonction FeexPay :

1. vérifier le schéma réel de `orders`, `payments` et `payment_status_history` ;
2. vérifier le backup production ;
3. tester l’idempotence et la validation du montant ;
4. confirmer dans la documentation FeexPay le format POST et les champs du webhook ; FeexPay documente une validation serveur par référence, montant et relecture du statut fournisseur, sans header secret obligatoire ;
5. déployer la fonction avec les secrets déjà configurés ;
6. vérifier les logs sans afficher de secret ;
7. réaliser un test sandbox contrôlé avant le live.

Pour Sandbox, utiliser `FEEXPAY_BASE_URL=https://sandbox-api.feexpay.me` et la clé privée commençant par `test_key_`. Le worker sélectionne automatiquement cette URL si `FEEXPAY_BASE_URL` est absent et que la clé commence par `test_key_`; sinon il utilise l’API live `https://api-v2.feexpay.me`. `FEEXPAY_SHOP_ID` doit être le shop public ID du même tableau de bord sandbox que la clé. Aucun ancien fournisseur de paiement n’est requis par le chemin V1.
