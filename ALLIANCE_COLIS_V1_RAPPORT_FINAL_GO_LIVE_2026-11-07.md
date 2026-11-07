# Alliance Colis V1 — Rapport final complet de validation GO pour Live

**Date de contrôle :** 7 novembre 2026, UTC 20:57  
**Projet Supabase contrôlé :** `cyhegnomrlzdbeepfnia`  
**Branche contrôlée :** `master`  
**Commit final contrôlé :** `9f8bf9d119b0f61c2ec2e9af3573e56cade94ec8`  
**Environnement base de données :** Sandbox Supabase  
**Méthode :** audit des sources, validation CI, re-audit Supabase en lecture seule, contrôle HTTP du domaine public et classement strict des preuves.

---

## 1. Verdict exécutif

### Verdict technique du commit `master` : GO

Le commit final est techniquement cohérent sur les contrôles exécutés :

- la CI GitHub Actions est verte sur le commit final ;
- le frontend passe le lint et le build local ;
- `npm audit` retourne zéro vulnérabilité connue ;
- l’alerte Dependabot liée à `minimatch` a été corrigée dans le lockfile ;
- aucune fonction `SECURITY DEFINER` n’est encore exécutable par `anon` dans le contrôle Supabase actuel ;
- aucune table publique RLS sans policy n’a été détectée dans le contrôle actuel ;
- les compteurs métier contrôlés sont cohérents avec l’état Sandbox observé ;
- les webhooks enregistrés sont tous traités et aucun webhook non traité n’est observé ;
- aucune livraison `delivered` sans confirmation n’est observée ;
- aucun crédit wallet invalide n’est observé.

### Verdict de mise en production commerciale immédiate : NO-GO

Le projet ne doit pas encore être déclaré **GO Live commercial définitif**, pour deux raisons démontrées :

1. **Le domaine public sert toujours un ancien bundle frontend.** Le build validé dans `master` n’est pas celui servi par `https://alliancecolis.com/`.
2. **Les preuves FeexPay Live ne sont pas disponibles.** Les contrôles financiers et de webhook portent sur le Sandbox ; aucun test contrôlé du webhook, du paiement et du payout en environnement Live n’a été produit.

Le statut correct est donc :

> **GO technique pour préparer et exécuter la release ; NO-GO pour ouvrir commercialement le Live avant publication du frontend et recette Live contrôlée.**

---

## 2. Référentiel de preuves

| Niveau | Signification |
|---|---|
| **Vérifié** | Résultat direct d’une commande, de la CI, d’une requête Supabase ou d’un contrôle HTTP daté. |
| **Partiel** | Le code ou la configuration existe, mais le parcours réel complet n’est pas démontré. |
| **Non validé** | Aucune preuve suffisante dans l’environnement contrôlé. |
| **Blocage** | Condition qui interdit le basculement commercial immédiat. |

Aucune clé API, secret FeexPay, token Mapbox ou donnée personnelle n’a été exposé dans ce rapport.

---

## 3. Version et intégrité du dépôt

### Preuves vérifiées

- `master` pointe sur `9f8bf9d119b0f61c2ec2e9af3573e56cade94ec8`.
- Le commit précédent contient la correction Dependabot : `4ca108b`, `fix(deps): pin patched minimatch release`.
- Le dernier commit contient uniquement le formatage Deno requis par la CI : `9f8bf9d`, `style: format payout webhook query`.
- Le dépôt est propre après publication, à l’exception d’artefacts locaux de build restaurés avant le rapport.
- Le rapport est versionné dans le dépôt sur `master`.

### CI GitHub Actions

Workflow contrôlé : `Frontend CI`  
Run contrôlé : `42413095032`  
Commit : `9f8bf9d119b0f61c2ec2e9af3573e56cade94ec8`  
Conclusion : **success**  
Mise à jour : `2026-11-07T20:53:08Z`

Jobs validés :

- `frontend` : **success** ;
- `Deploy live courier navigation` : **success**.

La CI exécute notamment l’installation verrouillée, le lint, le build, les contrôles Deno, le type-check des Edge Functions FeexPay et les tests de guards FeexPay.

---

## 4. Frontend et publication publique

### Validation locale du build

Sur le commit final :

- `npm ci` : réussi ;
- `npm audit --audit-level=moderate` : **0 vulnérabilité** ;
- `npm run lint` : réussi ;
- `npm run build` : réussi ;
- le build produit les assets frontend et injecte le précache PWA.

La vulnérabilité Dependabot modérée concernait `minimatch` dans la chaîne ESLint. La version `11.0.1` est maintenant imposée dans `frontend/package.json` et `frontend/package-lock.json`.

### Contrôle du domaine public

Contrôle HTTP effectué sur `https://alliancecolis.com/` avec cache désactivé côté requête :

| Contrôle | Résultat |
|---|---|
| HTTP | `200` |
| `cf-cache-status` | `DYNAMIC` |
| Bundle JavaScript public | `/assets/index-BH6RULpS.js` |
| Bundle CSS public | `/assets/index-BoR1bdFb.css` |
| `ExternalDelivery` dans l’index HTML | absent |
| `PaymentSuccessCard` dans l’index HTML | absent |
| `geocode-delivery-address` dans l’index HTML | absent |
| `checkout_cart_with_quote` dans l’index HTML | absent |

Le domaine public répond correctement, mais il ne sert pas la version frontend correspondant au commit validé. Le problème n’est donc pas une simple erreur de lint ou de build local : il s’agit d’un écart de publication/hébergement.

### Blocage P0

Identifier le projet Cloudflare Pages réellement relié à `alliancecolis.com`, publier le build issu de `master`, puis vérifier publiquement :

1. le hash de l’asset servi correspond au nouveau build ;
2. le marqueur de déploiement correspond au commit publié ;
3. le parcours GPS/devis est visible ;
4. le sticker de succès du paiement est visible ;
5. le domaine `www` éventuel et le domaine racine servent la même release.

Tant que cette preuve n’existe pas, l’expérience commerciale publique n’est pas validée.

---

## 5. FeexPay — paiement, webhook et payout

### État Sandbox mesuré

Les compteurs actuels Supabase sont :

| Élément | Valeur |
|---|---:|
| Paiements | 12 |
| Paiements `paid` | 12 |
| Lignes `payment_webhooks` | 13 |
| Webhooks non traités | 0 |
| Commandes | 8 |
| Livraisons | 12 |
| Tentatives payout FeexPay | 9 |
| Tentatives payout réussies/payées | 1 |
| Transactions wallet | 47 |
| Demandes de retrait | 14 |

Ces chiffres montrent une amélioration nette par rapport à l’état historique où `payment_webhooks` était vide. Ils ne prouvent toutefois que le fonctionnement observé dans le Sandbox.

### Contrôles positifs

- Aucun webhook non traité n’est présent dans le contrôle actuel.
- Le webhook FeexPay utilise une validation serveur et une logique d’idempotence versionnée.
- Le statut fournisseur doit être vérifié avant la confirmation métier.
- Les paiements payés contrôlés sont associés à des transitions post-paiement cohérentes.
- Une seule tentative payout réussie est actuellement mesurée dans le périmètre contrôlé.
- Aucun crédit wallet invalide n’est observé.

### Limites non levées

Les scénarios suivants ne disposent pas tous d’une preuve de recette complète et indépendante :

- paiement refusé ;
- paiement annulé ;
- timeout fournisseur ;
- callback rejoué après succès ;
- callback rejoué après erreur ;
- montant fournisseur différent du montant attendu ;
- `callback_info` absent ou incohérent ;
- référence fournisseur absente ;
- payout réussi avec retour fournisseur réel ;
- payout refusé ou expiré ;
- réconciliation d’un payout sans référence.

### Verdict financier

**Payin Sandbox : GO contrôlé.**  
**Payout Sandbox : partiellement validé.**  
**FeexPay Live : non validé.**

Aucune activation Live ne doit être déclarée avant la vérification explicite des secrets Live, de l’URL fournisseur Live, de l’URL webhook Live et d’un test de faible montant approuvé selon la procédure interne.

---

## 6. GPS, Mapbox, devis et tarification

### Éléments validés dans le code et le Sandbox

- Le géocodage est réalisé côté serveur via Edge Function.
- Le devis utilise la distance routière Mapbox et non une distance géométrique approximative.
- Le calcul tarifaire serveur applique la règle métier versionnée : base de `1000 FCFA` jusqu’à 5 km, puis `100 FCFA` par kilomètre supplémentaire selon le contrat déployé.
- Le checkout exige des coordonnées confirmées et rejette les coordonnées placeholder `0,0` dans le nouveau parcours.
- Les fonctions de géocodage, de devis et de routage sont présentes dans le dépôt et dans le déploiement Sandbox contrôlé.
- La localisation de boutique et l’origine entrepôt sont intégrées au flux de résolution d’origine.

### Limite de recette

Le contrôle public révèle que le frontend servi ne contient pas encore les marqueurs attendus du nouveau parcours. La chaîne complète recherche d’adresse → pin confirmé → devis serveur → paiement n’est donc pas validée sur la version actuellement visible par les utilisateurs publics.

### Verdict

**Architecture GPS/tarification : GO technique.**  
**Expérience publique GPS/tarification : non validée tant que le frontend public n’est pas réaligné.**

---

## 7. Fulfillment, dispatch et confirmation de livraison

### État métier actuel

- Livraisons : 12.
- Livraisons `delivered` : 12.
- Livraisons livrées sans confirmation : 0.
- Le RPC client de confirmation est l’autorité serveur pour la transition finale.
- La confirmation par code manuel/QR est vérifiée côté serveur.
- Le parcours coursier ne doit pas pouvoir marquer directement une livraison comme livrée sans confirmation client conforme.
- Aucun crédit wallet invalide n’est observé dans le contrôle actuel.

### Incohérence historique traitée

L’incident où le coursier voyait une course en cours alors que le client voyait une réception confirmée a été analysé. Les références de course affichées dans les captures correspondaient à deux livraisons différentes. La livraison concernée a finalement été confirmée côté serveur, avec état `delivered` et confirmation enregistrée.

### Validation restante

Une recette E2E indépendante doit encore être exécutée sur une commande de test dédiée avec quatre comptes distincts : client, vendeur, coursier et administrateur. Elle doit couvrir la séquence complète : commande → paiement → préparation → dispatch → acceptation coursier → livraison → confirmation client → règlement différé.

### Verdict

**Cohérence des données actuelles : GO contrôlé.**  
**Recette E2E commerciale indépendante : partielle.**

---

## 8. Wallet, règlement différé et payout

### Contrôles positifs

- 47 transactions wallet sont présentes.
- Aucun crédit wallet d’un montant inférieur ou égal à zéro n’est observé.
- Les règles d’idempotence par référence de livraison/bénéficiaire sont versionnées.
- Les contrôles précédents n’ont pas montré de doublon de crédit pour une même livraison et un même bénéficiaire.
- Les transitions payout sont bornées par statut et référence fournisseur.
- Les demandes de retrait et leurs tentatives sont séparées du crédit interne de livraison.

### Limites

- La preuve de payout externe FeexPay en Live n’existe pas.
- Le contrôle actuel ne remplace pas une recette d’échec, timeout, retry et réconciliation fournisseur.
- Les alertes Supabase incluent encore de nombreuses fonctions `SECURITY DEFINER` appelables par `authenticated`; leur maintien est parfois intentionnel, mais chaque fonction financière doit rester soumise à un contrôle d’identité ou de rôle dans son corps.

### Verdict

**Wallet interne : GO technique contrôlé.**  
**Payout externe Live : non validé.**

---

## 9. Sécurité Supabase et RLS

### Résultats actuels

Le contrôle SQL actuel indique :

- fonctions `SECURITY DEFINER` exécutables par `anon` : **0** ;
- tables publiques avec RLS activé mais sans policy : **aucune dans le contrôle actuel**.

La correction précédemment appliquée a supprimé l’exécution anonyme inutile de `get_public_referral_campaign_window()`.

### Alerte Supabase restante

L’Advisor Supabase signale encore **82 fonctions `SECURITY DEFINER` exécutables par `authenticated`**. Le signal est réel mais générique. Il comprend des RPC métier utilisées par l’application, notamment :

- administration ;
- checkout ;
- dispatch ;
- coursier ;
- vendeur ;
- confirmation de livraison ;
- wallet ;
- retraits ;
- parrainage.

Ce nombre ne prouve pas à lui seul une compromission. Il impose néanmoins une revue continue des fonctions exposées. Les fonctions financières et administratives doivent conserver un contrôle explicite de session, de propriété, de rôle, de montant, de statut et d’idempotence.

### Performance et gouvernance

L’Advisor performance signale principalement :

- des tables de sauvegarde sans clé primaire ;
- des index non utilisés ;
- plusieurs policies permissives cumulées ;
- des coûts potentiels de maintenance et de planification.

Ces alertes sont importantes pour la robustesse et la montée en charge, mais elles ne constituent pas, dans les preuves actuelles, un blocage fonctionnel immédiat du flux commercial. Elles doivent rester dans la feuille de route de durcissement.

### Verdict sécurité

**Exposition anonyme critique contrôlée : GO.**  
**Durcissement complet de toutes les fonctions SECURITY DEFINER : amélioration continue requise.**

---

## 10. Authentification, rôles, KYC et administration

### État vérifié

- Les rôles client, vendeur, coursier et administrateur sont pris en charge par le frontend et les RPC métier.
- Les RPC administratives contrôlées vérifient `is_admin_user()` dans leur logique.
- Les fonctions de wallet utilisent les contrôles de propriété et d’identité prévus.
- Les flux KYC et les fonctions d’administration existent dans le dépôt et dans le schéma déployé.

### Limites

- Une matrice complète de tests avec comptes distincts n’a pas été rejouée dans cette dernière passe.
- La protection Supabase Auth contre les mots de passe compromis doit être vérifiée explicitement dans le projet cible avant Live.
- Aucun secret Live n’est attesté par ce rapport, car les valeurs ne sont jamais affichées.

### Verdict

**Architecture des rôles : GO technique.**  
**Recette opérationnelle multi-comptes avant ouverture commerciale : obligatoire.**

---

## 11. Parrainage et notifications partenaires

### Éléments validés dans le périmètre projet

- La création de campagne est conçue autour d’une campagne unique active selon les règles R2/R3.
- L’activation est contrôlée par date et horloge serveur.
- Le parrainage est masqué pour les rôles non concernés lorsque le système est désactivé ou hors fenêtre.
- Les notifications de lancement pour vendeurs et coursiers sont versionnées dans la migration R4.
- Les anciennes campagnes `closed` confirmées ont été supprimées dans le Sandbox selon l’autorisation explicite reçue.

### Limites

- La recette complète du calendrier, du fuseau, de l’activation différée et de la notification push n’a pas été réalisée dans un environnement Live.
- Les montants de bonus et les écritures de ledger doivent continuer à être vérifiés par campagne et par bénéficiaire avant l’ouverture commerciale.

### Verdict

**Fonctionnel et financier dans le Sandbox : GO contrôlé.**  
**Ouverture commerciale du programme : conditionnée à une recette d’activation et de notification.**

---

## 12. Conditions impératives pour convertir le verdict en GO Live définitif

Les actions suivantes sont des gates de release, pas des recommandations facultatives :

### Gate A — Publication frontend

- Publier le build issu de `master` sur le fournisseur réellement relié à `alliancecolis.com`.
- Vérifier le bundle servi sur le domaine racine et le domaine `www` éventuel.
- Vérifier les fonctionnalités GPS, devis, paiement et sticker de succès dans le bundle public.
- Conserver le hash et le marqueur du déploiement comme preuve.

### Gate B — Configuration Live FeexPay

- Vérifier `FEEXPAY_ENVIRONMENT=production` dans l’environnement Live.
- Vérifier l’URL API FeexPay Live.
- Vérifier la clé API Live dans le gestionnaire de secrets sans la révéler.
- Vérifier `FEEXPAY_PAYOUT_WEBHOOK_AUTHORIZATION` dans l’environnement Live.
- Vérifier la configuration de l’URL webhook côté FeexPay.

### Gate C — Recette financière contrôlée

- Exécuter un paiement Live de faible montant selon la procédure approuvée.
- Obtenir la ligne `payment_webhooks` correspondante.
- Vérifier la transition paiement → commande → fulfillment.
- Rejouer le callback ou vérifier le comportement idempotent avec le fournisseur selon une procédure sûre.
- Exécuter un payout contrôlé si autorisé, puis vérifier le retour fournisseur et l’unicité du crédit wallet.

### Gate D — Recette E2E logistique

- Utiliser quatre comptes distincts : client, vendeur, coursier et admin.
- Confirmer la géolocalisation réelle du client.
- Comparer distance routière et prix calculé.
- Vérifier le dispatch, l’acceptation coursier, la navigation et la confirmation client.
- Vérifier qu’une seconde confirmation ne crée aucun second règlement.

### Gate E — Exploitation et retour arrière

- Vérifier sauvegardes et restauration testée.
- Documenter le rollback frontend et Edge Functions.
- Vérifier les journaux d’erreurs et alertes après déploiement.
- Définir le responsable et le délai de réaction pour paiement, livraison et incident sécurité.

---

## 13. Décision finale

### Décision au 7 novembre 2026

| Domaine | Décision |
|---|---|
| Code `master` | **GO** |
| CI/CD du commit final | **GO** |
| Dépendances frontend | **GO — 0 vulnérabilité npm détectée** |
| Supabase Sandbox — paiements/webhooks | **GO contrôlé** |
| Supabase Sandbox — wallet et cohérence livraison | **GO contrôlé** |
| Sécurité anonyme Supabase | **GO contrôlé** |
| Sécurité globale et performance | **GO conditionnel — alertes de gouvernance restantes** |
| Frontend public | **NO-GO — ancien bundle servi** |
| FeexPay Live | **NO-GO — preuve Live absente** |
| Lancement commercial immédiat | **NO-GO** |

### Verdict de release

> **Alliance Colis V1 est techniquement prête pour la phase de préparation Live, mais le GO commercial définitif n’est pas encore accordé.**
>
> **Le lancement pourra être déclaré GO uniquement après publication vérifiée du frontend correspondant à `master` et exécution documentée de la recette FeexPay Live + E2E logistique.**

Ce verdict est volontairement conservateur : il protège les flux financiers, les clients et les coursiers contre une mise en production déclarée sur la base de preuves Sandbox ou d’un frontend qui n’est pas réellement celui du dépôt validé.
