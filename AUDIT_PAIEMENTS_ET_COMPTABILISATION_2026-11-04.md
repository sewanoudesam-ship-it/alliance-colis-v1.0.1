# Audit des paiements et de la comptabilisation administrative — 4 novembre 2026

**Périmètre :** projet Supabase Alliance Colis, sources locales actuellement alignées sur `master` (`be6b562`), journaux Supabase du 4 novembre 2026 autour des tests et lecture des lignes les plus récentes. Toutes les vérifications de base et de logs ont été effectuées en lecture seule. Aucun code ni schéma n’a été modifié; aucun déploiement n’a été lancé.

## Résultats des deux opérations les plus récentes

| Flux | Heure UTC | Montant | État constaté | Conclusion |
|---|---:|---:|---|---|
| Payin FeexPay | 00:08:23 | 2 700 FCFA | Paiement `paid`; commande `delivered` | Le journal montre la création de paiement, la confirmation serveur et un webhook FeexPay reçu avec HTTP 200. Ce payin est confirmé dans les données consultées. |
| Retrait / payout Moov | 00:04:29 | 5 000 FCFA | Demande `pending`; aucune tentative payout associée | Aucune ligne liée dans `feexpay_payout_attempts` et aucun appel `feexpay-create-payout` visible dans les logs consultés entre 00:03:30 et 00:06:30 UTC. Le crédit du bénéficiaire et l’envoi effectif à FeexPay ne sont donc pas démontrés. |

**Conséquence opérationnelle du retrait :** ne pas le relancer manuellement avant d’avoir rapproché son identifiant avec le compte FeexPay et vérifié l’état du bénéficiaire. L’état local ne prouve ni un débit effectif par FeexPay ni une absence absolue de mouvement côté opérateur; la vérification externe reste nécessaire pour exclure tout risque de doublon.

## Constat sur les indicateurs administratifs

1. `frontend/src/components/admin/AdminAnalytics.tsx` calcule `volume` comme la somme de `total_amount` sur **toutes** les commandes de la période filtrée. Il n’exclut pas les commandes en attente, échouées ou annulées. La carte « Volume affiché » de `AdminDashboard.tsx` additionne également les montants de toutes les commandes chargées sans filtre d’état.
2. Dans la base consultée, une commande annulée de **50 600 FCFA** n’a aucun paiement associé. Elle constitue un cas concret qui peut être incluse dans le « Volume affiché » malgré l’absence de paiement.
3. L’agrégat SQL `admin_shop_accounting_analytics` utilise le statut métier de la commande (`paid`, `preparing`, `in_delivery`, `delivered`, `completed`) pour calculer commandes/ventes. Il ne vérifie pas directement l’existence d’un paiement FeexPay confirmé. Si le statut de commande est avancé avant la confirmation financière, le chiffre d’affaires peut être prématurément retenu.
4. Le retrait sortant est comptabilisé dans l’historique des retraits/payouts; il ne doit jamais être ajouté aux ventes ni au chiffre d’affaires. Les montants `pending` ou `reconciliation_pending` doivent rester séparés des montants `paid`/confirmés.

## Correction minimale proposée

**Source de vérité : le paiement confirmé, et non le seul statut logistique de la commande.** Pour les indicateurs de revenu, inclure une commande uniquement s’il existe un paiement associé avec `payments.status = 'paid'` et `payments.paid_at IS NOT NULL` (ou l’équivalent de confirmation canonique réellement garanti par le RPC). Utiliser un `EXISTS` ou une agrégation dédupliquée par commande pour empêcher qu’un historique de tentatives de paiement multiplie le montant. Garder le statut de commande pour les indicateurs opérationnels de livraison.

Concrètement, le correctif le plus court doit :

- corriger la somme `volume` d’`AdminAnalytics` et la carte « Volume affiché » pour ne sommer que les commandes ayant un paiement confirmé;
- corriger `admin_shop_accounting_analytics` sur le même critère, afin que les ventes boutiques et commandes dites payées ne reposent pas uniquement sur le statut métier;
- conserver des compteurs distincts : **commandes créées**, **paiements en attente**, **ventes encaissées**, **échecs/remboursements**, **retraits en attente**, **retraits payés**. Les retraits ne sont pas des ventes.

Une simple exclusion des statuts `pending` en frontend serait moins robuste : elle laisse l’agrégat SQL exposé à une transition prématurée de commande et peut diverger entre les vues admin. Le bon correctif minimal est un filtre de paiement confirmé commun aux agrégats frontend et SQL, sans refondre le système de paiement.

## Vérifications à réaliser après correction, avant publication

1. Rejouer les calculs sur une commande non payée, une commande payée, une commande annulée sans paiement et une commande avec plusieurs tentatives de paiement.
2. Confirmer que seule la commande avec paiement confirmé entre dans le revenu; le montant apparaît une seule fois.
3. Vérifier que le payout en `pending`/`reconciliation_pending` reste hors chiffre d’affaires et qu’un webhook répété ne double pas le règlement.
4. Pour le retrait du 4 novembre, rapprocher manuellement l’opération dans FeexPay Sandbox et examiner pourquoi la demande est restée sans tentative enregistrée avant tout nouvel essai.

## Sources examinées

- `frontend/src/components/admin/AdminAnalytics.tsx`
- `frontend/src/components/admin/AdminDashboard.tsx`
- `supabase/migrations/20261023050000_admin_shop_accounting_analytics.sql`
- Tables Supabase consultées : `payments`, `orders`, `wallet_withdrawal_requests`, `feexpay_payout_attempts`
- Logs Edge/HTTP du projet Alliance Colis dans les fenêtres indiquées ci-dessus.

## Correctif comptable appliqué et état du chantier payout

Le correctif comptable est maintenant implémenté dans la copie de travail : le KPI administratif additionne les montants de paiements FeexPay confirmés, l’analytique mensuelle utilise la même preuve serveur, et la lecture des montants passe par un RPC `SECURITY DEFINER` limité aux administrateurs. Si cette lecture échoue, les KPI financiers affichent « — » au lieu de présenter un faux total à zéro. Le statut logistique reste séparé des encaissements. Build TypeScript/Vite et lint frontend réussis.

Le payout se bloque **après la création de la demande et avant l’appel de l’Edge Function** : les logs montrent le RPC `create_wallet_withdrawal_v2` réussi à 00:04:29, mais aucun POST à `feexpay-create-payout`; le retrait reste en attente et sans tentative. Le code Edge FeexPay actif est v16 et accepte bien le mode `automatic`. Son RPC système `start_feexpay_payout_system` verrouille la demande et ne rappelle pas le prestataire lorsqu’une tentative existe déjà, donc la protection contre un double envoi est présente côté backend. Le code frontend actuellement dans le dépôt appelle l’Edge Function après la création du retrait. Le décalage indique que le navigateur a probablement exécuté une version frontend différente/ancienne ou n’a pas terminé le second appel; il faut confirmer la publication effective du frontend et l’appel réseau depuis le navigateur avant un nouvel essai.

**État de publication :** la migration `20261104002814_admin_accounting_confirmed_payments_20261104` a été appliquée au projet `cyhegnomrlzdbeepfnia` avec l’autorisation explicite de l’administrateur, puis vérifiée dans l’historique Supabase et dans les droits d’exécution. La version de migration du dépôt est alignée sur Supabase. Les corrections frontend ont été poussées sur `master` au commit `c53d964`. Le workflow GitHub `Frontend CI` était en cours au dernier contrôle; il construit et teste le frontend, puis le job `master` peut déployer la fonction de navigation live. Un workflow manuel distinct déploie les fonctions FeexPay. Aucun workflow examiné ne publie lui-même le frontend; l’hébergement doit donc être vérifié séparément avant de considérer l’interface mise à jour.

Le retrait de 5 000 FCFA reste à rapprocher avant de le reprendre. Aucun second retrait n’a été créé et aucun payout n’a été déclenché pendant cet audit.
