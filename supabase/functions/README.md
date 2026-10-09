# Edge Functions — Alliance Colis V1

Les secrets de paiement restent exclusivement côté serveur Supabase et ne doivent jamais être placés dans le frontend, Git ou une migration.

## Fonctions actuellement déployées en production

| Fonction | Statut | Rôle |
| --- | --- | --- |
| `automatic-order-fulfillment` | Active | Traitement normal du fulfillment après confirmation serveur |
| `send-web-push` | Active | Envoi des notifications push natives |
| `reject-kyc-and-notify` | Active | Refus KYC admin avec email obligatoire avant mise à jour du statut |

## Refus KYC — email obligatoire

L’administration doit utiliser `reject-kyc-and-notify` pour refuser un dossier KYC. La
fonction exige un JWT valide, vérifie que l’appelant possède le rôle `admin`, exige un
motif non vide, envoie le message au champ `profiles.email` via Resend depuis
`contact@alliancecolis.com`, puis seulement après succès passe le dossier à `rejected`.
En cas d’échec de configuration ou d’envoi email, le dossier reste `pending` et le
frontend affiche une erreur ; aucun refus silencieux n’est accepté.

Secrets obligatoires dans les secrets Supabase du projet production :

- `RESEND_API_KEY` : clé serveur Resend, jamais exposée au frontend ;
- `RESEND_FROM_EMAIL` : doit être `contact@alliancecolis.com` (ou omis, car cette valeur
  est la valeur par défaut de la fonction).

Le domaine `alliancecolis.com` et l’adresse `contact@alliancecolis.com` doivent être
vérifiés dans Resend avant tout test réel. La clé `RESEND_API_KEY` n’était pas présente
dans l’environnement de développement lors de l’audit ; le déploiement de la fonction
est donc effectué, mais l’envoi réel reste volontairement en échec fermé tant que le
secret et la vérification du domaine ne sont pas configurés.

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
