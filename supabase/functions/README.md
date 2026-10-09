# Edge Functions — Alliance Colis V1

Les secrets de paiement restent exclusivement côté serveur Supabase et ne doivent jamais être placés dans le frontend, Git ou une migration.

## Fonctions actuellement déployées en production

| Fonction | Statut | Rôle |
| --- | --- | --- |
| `automatic-order-fulfillment` | Active | Traitement normal du fulfillment après confirmation serveur |
| `send-web-push` | Active | Envoi des notifications push natives |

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

La confirmation du paiement doit être traitée par un endpoint serveur FeexPay dédié et idempotent. Le retour navigateur ne doit jamais être considéré comme une preuve de paiement.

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
4. confirmer dans le compte FeexPay le mécanisme d’authentification du webhook ; tant qu’aucune signature ou clé de webhook n’est documentée/configurée, la fonction doit rester protégée et non déployée ;
5. déployer la fonction avec les secrets déjà configurés ;
6. vérifier les logs sans afficher de secret ;
7. réaliser un test sandbox contrôlé avant le live.

Aucun ancien fournisseur de paiement n’est requis par le chemin V1.
