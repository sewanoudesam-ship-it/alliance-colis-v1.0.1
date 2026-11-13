# Alliance Colis V1 — Feuille de route et checklist de passage en production

**Statut de cette feuille de route :** plan de travail, pas une autorisation de déploiement.  
**Source de vérité métier :** [cahier des charges V1.0.1](./ALLIANCE_COLIS_V1_SPECIFICATION_REFERENCE.md).  
**Base de départ :** audit technique du 19 octobre 2026, complété par les audits Sandbox, le déploiement de la PR #92 du 8 novembre 2026 et les correctifs de géolocalisation/dispatch du 9 novembre 2026.
**Décision actuelle :** **NO-GO production commerciale et Live financier** jusqu’à la clôture documentée des portes P0, de la recette Android et des preuves financières ci-dessous. Le socle technique cartographie/dispatch est toutefois en état de validation terrain.

Cette feuille de route reprend des pratiques d’ingénierie utilisées par les organisations qui opèrent des systèmes à paiements : changements traçables, séparation des environnements, permissions minimales, tests reproductibles, validation progressive, observabilité et plan de retour arrière. Elle ne modifie pas les règles métier d’Alliance Colis.

## Mise à jour du 3 novembre 2026 — état du terrain et retraits FeexPay Sandbox

Le master a avancé depuis le précédent chantier : les commits `86c0902` (historique des retraits propriétaire), `ca6ec27` (traçabilité admin) et `78d86df` (arrêt d’une boucle d’actualisation du support) sont intégrés. La base Supabase réelle a aussi évolué au-delà du dépôt Git : elle contient `automatic_feexpay_payout_ci_channels` (`20261102103140`), puis les migrations d’historique propriétaire (`20261102104852`) et admin (`20261102105915`). Les Edge Functions de paiement sortant sont déjà actives : `feexpay-create-payout` v16 avec JWT requis et `feexpay-payout-webhook` v11 avec authentification d’en-tête applicative. Le titulaire peut être autorisé au mode `automatic` dans l’Edge Function, qui utilise la RPC système restreinte à `service_role`. Le responsable indique que les paiements entrants FeexPay Sandbox passent; cette information reste une validation utilisateur, pas une preuve de payout E2E.

Le contrat backend actif réserve les fonds et crée d’abord une demande; le code Edge v16 peut ensuite démarrer une tentative persistée au nom du système. Les replays consultent la tentative existante, et les règles SQL limitent la RPC système à `service_role`; une finalisation terminale d’échec recrédite de manière idempotente. Le webhook v11 valide un en-tête configuré avant le rapprochement. **Important :** les versions déployées valident que la clé et l’URL correspondent à l’environnement déclaré, mais leur code accepte `sandbox` ou `production`; elles ne sont pas verrouillées Sandbox-only. L’écran frontend local devait encore appeler explicitement le mode `automatic` : sans ce champ, l’Edge v16 prend le mode admin par défaut et refusera un appel propriétaire.

**État de validation au 3 novembre 2026 :** la table `feexpay_payout_attempts` ne contient aucune tentative (agrégation par réseau/statut vide) et les Edge logs ciblés ne montrent aucun appel sur les dernières 24 h; donc aucun payout Sandbox/Live n’est prouvé par ces sources. Les privilèges vérifiés sont cohérents avec un lancement réservé à `service_role` pour la RPC système, tandis que `create_wallet_withdrawal_v2` est réservé à `authenticated`. Une migration provisoire créée localement ne correspondait pas au versioning déjà appliqué sur Supabase (`20261102103140`) et a été retirée; ne pas la réintroduire ni la pousser sous un nouveau versioning sans resynchroniser le SQL réel. Le contrat d’invocation frontend a été corrigé localement pour transmettre `mode: "automatic"`; build/lint et tests doivent être revalidés après cette correction. Aucun payout réel n’a été lancé ou observé. Cela ne lève pas le **NO-GO Live**.

**Ordre de publication à respecter :** ne pas réappliquer la migration déjà enregistrée ni redéployer les fonctions tant que les versions source de Supabase ne sont pas synchronisées avec le dépôt et l’environnement actif vérifié sans exposer de secrets. Avant d’exposer le frontend, envoyer `mode: "automatic"` au endpoint déjà déployé, garder l’appel déclenché uniquement par une confirmation explicite du titulaire, et tester d’abord en Sandbox MTN, Moov et Wave. Le webhook reste JWT désactivé pour recevoir le prestataire, mais il impose son propre secret d’autorisation; ne jamais l’ouvrir sans ce contrôle. Vérifier le workflow CI courant avant tout push, sans présumer que master déploie automatiquement les fonctions.

**Porte réseau Live :** la documentation FeexPay indique qu’une liste blanche IP est requise pour les payouts en production, tandis que Sandbox ne requiert pas de configuration préalable. Les Edge Functions Supabase n’ont pas d’IP de sortie stable; l’option IPv4 dédiée Supabase concerne l’entrée vers Postgres et ne résout pas ce besoin. Avant tout payout Live, il faudra faire sortir les requêtes payout par un proxy/gateway serveur à IP publique fixe, faire enregistrer cette IP exacte par FeexPay, puis valider le chemin en production contrôlée. Références : [FeexPay Sandbox et passage en production](https://docs.feexpay.me/?section=sandbox&version=v2), [limite d’egress des Edge Functions Supabase](https://supabase.com/docs/guides/troubleshooting/why-supabase-edge-functions-cannot-provide-static-egress-ips-for-whitelisting-3d78b0), [IPv4 dédiée Supabase — ingress Postgres](https://supabase.com/docs/guides/platform/ipv4-address).

**Prochaine action :** aligner le code source Git sur les migrations et Edge Functions déjà actives, corriger le paramètre du frontend en `mode: "automatic"`, puis faire passer CI. Après cela, effectuer une seule preuve contrôlée de payout Sandbox avec un compte de test autorisé, puis couvrir séparément les trois canaux, les états de succès/échec/attente, le webhook répété et le timeout sans second envoi. Avant toute preuve ou activation Live, confirmer que `FEEXPAY_ENVIRONMENT` est `sandbox` et utiliser uniquement des bénéficiaires de test. Sources : [API payout FeexPay](https://docs.feexpay.me/?section=payout&version=v2) et [Sandbox FeexPay](https://docs.feexpay.me/?section=sandbox&version=v2).

### Mise à jour du 9 novembre 2026 — champs de coordonnées du frontend

Les champs de saisie manuelle Latitude/Longitude ont été retirés du checkout client et du formulaire de course externe (points de récupération et de livraison). L’affichage des coordonnées brutes dans les suggestions d’adresse et les textes temporaires du formulaire a également été supprimé. Les seules saisies numériques de coordonnées conservées sont celles de l’administration pour les entrepôts et des boutiques pour leur localisation.

Cette réduction porte uniquement sur l’interface de saisie : la géolocalisation navigateur, l’autocomplete/géocodage, le repère déplaçable, le reverse-geocoding, l’état React des coordonnées, la résolution et confirmation serveur, les devis, les créations de commande/course, les positions coursier et le dispatch restent en place. Aucun service/RPC Supabase, schéma, règle financière ou historique n’a été modifié.

**Validation locale :** Node `v24.22.0`; `npm run lint` et `npm run build` passent, y compris le type-check TypeScript. La compilation régénère 22 assets PWA pré-cachés. Le build signale toujours le gros chunk Mapbox (avertissement non bloquant). La validation réelle sur Android et les scénarios terrain de commande/course restent à exécuter; cette modification ne lève donc pas le **NO-GO** ni ne remplace la recette opérationnelle.

## 1. Règles de gouvernance à préserver

- [ ] Garder le cahier des charges V1.0.1 comme référence métier unique. En cas de divergence entre une implémentation, un ancien document ou une règle codée en dur et le cahier, ouvrir une correction traçable; ne pas modifier la règle par interprétation technique.
- [ ] Ne pas changer les règles commerciales sans validation explicite du responsable métier.
- [ ] Effectuer les calculs financiers côté serveur; le frontend affiche les montants renvoyés par les services autorisés et ne devient pas une seconde source de calcul.
- [ ] Faire passer tout changement de schéma par une migration versionnée, revue et testée.
- [ ] Ne pas recalculer automatiquement les transactions, paiements, mouvements de wallet ou décisions historiques.
- [ ] Séparer le travail local, la validation en préproduction et le déploiement production. Une migration préparée ou un test réussi n’est pas une autorisation de publier.
- [ ] Conserver pour chaque porte de validation une preuve datée : commit, résultat de CI, version de migration, requêtes de contrôle, scénarios E2E et marqueur de déploiement.

## 2. État de préparation déjà connu

- [x] Le cahier des charges fourni a été copié à l’identique dans le dépôt et référencé dans le README.
- [x] Une migration locale versionnée et un test SQL de régression ont été préparés pour le barème vendeur et le partage 81/19.
- [x] Le schéma consolidé local a été corrigé pour ne pas réintroduire les anciens seuils dans son flux historique.
- [x] Le parsing statique PostgreSQL des fichiers SQL a réussi.
- [ ] Les tests SQL n’ont pas encore été exécutés contre une base PostgreSQL de test.
- [ ] La migration n’a pas été appliquée à Supabase, en préproduction ou en production.
- [ ] Aucune validation E2E FeexPay ou payout réel/Sandbox n’est acquise par cette préparation.
- [ ] La production reste bloquée par les constats P0 de l’audit : frontend public en retard, callback FeexPay non démontré, payout Sandbox non finalisé et durcissement de sécurité restant à prouver.

## 3. Feuille de route par portes de validation

### Porte 0 — Geler le périmètre et nommer les responsables

**Objectif :** sécuriser une définition commune de « prêt pour la production » avant les changements.

- [ ] Désigner un responsable métier pour valider les règles commerciales et les exceptions.
- [ ] Désigner un propriétaire technique pour l’application et un propriétaire opérationnel des paiements et rapprochements.
- [ ] Confirmer l’environnement cible de chaque étape : local, test, préproduction/Sandbox et production/Live.
- [ ] Créer une version de release et figer le commit candidat; toute modification ultérieure doit repasser par CI et revue.
- [ ] Confirmer que le lancement initial couvre seulement les parcours convenus dans le cahier des charges; tenir les fonctionnalités incomplètes hors périmètre plutôt que de modifier leur règle.
- [ ] Tenir un registre des décisions métier et des risques acceptés; aucun risque financier ou de sécurité P0 ne peut être réputé accepté implicitement.

**Critère de sortie :** périmètre, responsables, commit candidat et critères de GO sont enregistrés.

### Porte 1 — Rendre le build et la livraison reproductibles

**Objectif :** savoir précisément quel code est testé et quel code sert le domaine public.

- [ ] Synchroniser la branche de release avec le commit approuvé; vérifier les différences entre dépôt, CI et environnement de déploiement.
- [ ] Exécuter lint, build, tests frontend, contrôles Deno/type-check des Edge Functions et tests SQL sur le commit candidat.
- [ ] Rendre la CI bloquante sur les erreurs de lint, build, typage, migration et tests financiers.
- [ ] Vérifier les variables d’environnement par environnement sans afficher ni copier de secret dans les journaux.
- [ ] Identifier le projet Cloudflare Pages réellement associé au domaine `alliancecolis.com`, la branche de build et la procédure de rollback.
- [ ] Produire un marqueur de déploiement avec commit, date et identifiant de build; le faire correspondre au bundle produit.
- [ ] Documenter qui peut fusionner, publier, revenir en arrière et accéder aux secrets de production.

**Critère de sortie :** build CI vert et méthode de déploiement/rollback reproductible sur préproduction.

### Porte 2 — Appliquer les règles financières sans toucher à l’historique

**Objectif :** une seule implémentation active des règles officielles, vérifiée avant tout lancement.

#### Barème et définition d’une vente

- [ ] Faire valider par le responsable métier la définition opérationnelle préparée : une vente correspond à une commande distincte de la boutique avec livraison réussie (`delivered` ou `completed`); la vente traitée est comptée une fois même si la commande n’a pas encore atteint son statut terminal.
- [ ] Vérifier le comportement de cette définition dans les cas commande multi-boutiques, livraison échouée, annulation, remboursement, paiement non confirmé et livraison confirmée avant mise à jour finale de la commande.
- [ ] Vérifier les limites exactes : 0 et 9 ventes → commission Alliance Colis de 5 %; 10 et 24 → 8 %; 25 et plus → 10 %.
- [ ] Préserver la base commerciale actuellement utilisée pour le calcul vendeur; confirmer avec le responsable métier que le montant issu des articles (actuellement `SUM(order_items.subtotal)`) reste la base prévue, sans y inclure arbitrairement la livraison.
- [ ] Rechercher chaque chemin actif qui calcule, stocke ou expose le taux : règles SQL, fonction de commission, trigger vendeur, règlement différé, Edge Functions et frontend.
- [ ] Vérifier que `shops.commission_rate` et `shops.total_sales` ne peuvent pas remplacer le calcul autoritatif lorsqu’ils sont dénormalisés ou incohérents.

#### Répartition livraison et disponibilité

- [ ] Tester le partage sur des montants entiers et décimaux : 81 % pour le coursier, part Alliance Colis déterminée par le reliquat arrondi, somme exacte égale au montant de référence.
- [ ] Vérifier qu’aucun chemin de clôture ne crédite le coursier immédiatement; son gain ne devient retirable que 10 minutes après la fin réussie et confirmée.
- [ ] Vérifier que la part Alliance Colis est comptabilisée de manière idempotente et rapprochable.
- [ ] Vérifier que le vendeur devient retirable 24 heures après la livraison réussie, avec le taux appliqué à la vente concernée.
- [ ] Vérifier que les demandes de retrait sont limitées au solde disponible; les montants en cours ou réservés ne sont pas réutilisables.

#### Migration et traitement de l’existant

- [ ] Relire la migration locale `20261019214000_align_official_financial_rules.sql` avec un reviewer base de données et finance.
- [ ] Exécuter ses assertions de seuils et d’arrondi sur une base de test migrée; le parsing statique seul ne remplace pas un test d’exécution.
- [ ] Vérifier le plan de migration, les dépendances des triggers, les permissions, les contraintes et les éventuels verrous.
- [ ] Comparer la configuration active avant/après sur une base de test et prouver que seules les règles de configuration et les définitions des chemins futurs changent.
- [ ] Inventorier les `scheduled_wallet_payouts` déjà créés avec les anciennes règles; les conserver sans réécriture automatique conformément au cahier et faire approuver séparément le traitement comptable de toute exception.
- [ ] Ne pas modifier automatiquement les wallet balances, transactions, paiements, ordres, livraisons, payouts déjà planifiés, anciens taux enregistrés ou compteurs historiques.
- [ ] Préparer une sauvegarde, un point de restauration et une procédure de correction manuelle auditée avant toute exécution distante.
- [ ] Appliquer d’abord la migration dans l’environnement de test/préproduction autorisé; contrôler les résultats et le rollback.
- [ ] Demander une autorisation explicite distincte avant application en production.

**Critère de sortie :** tous les tests financiers passent en base de test, les exceptions historiques sont documentées et aucune écriture rétroactive non autorisée n’a lieu.

### Porte 3 — Sécurité, identité et permissions

**Objectif :** aucun chemin public ne peut contourner l’authentification métier ou les contrôles financiers.

- [ ] Révoquer l’exécution `anon` des fonctions `SECURITY DEFINER` financières qui ne sont pas destinées aux clients; accorder seulement aux rôles requis.
- [ ] Revoir les fonctions exécutables par `authenticated` et tester chacune avec un JWT client non administrateur.
- [ ] Vérifier les privilèges de tables sensibles, RLS, policies et rôles `anon`, `authenticated`, vendeur, coursier, administrateur et `service_role`.
- [ ] Vérifier que les tables wallet, retraits, comptes bénéficiaires, audit financier, callbacks et tentatives de payout ne sont accessibles qu’aux rôles nécessaires.
- [ ] Exécuter les tests RLS avec des comptes distincts et prouver qu’un utilisateur ne peut ni consulter ni modifier les données d’un autre rôle.
- [ ] Activer et tester la protection Supabase Auth contre les mots de passe compromis selon la politique de sécurité convenue.
- [ ] Confirmer la validation de signature/secret, du statut fournisseur, du montant, de la devise, de la référence et de l’idempotence sur les callbacks FeexPay.
- [ ] Vérifier la séparation des secrets Sandbox/Live, leur rotation éventuelle et l’absence de secrets dans le frontend, les logs et le dépôt.
- [ ] Rejouer le Security Advisor Supabase et traiter tous les avis critiques/hauts; documenter les écarts restants avec leur propriétaire et échéance.

**Critère de sortie :** tests de permissions verts, aucun privilège public financier non justifié, aucun avis critique ouvert sans décision formelle.

### Porte 4 — Paiements, webhooks, payouts et rapprochement

**Objectif :** démontrer toute la chaîne asynchrone, y compris les cas incertains et les répétitions.

- [ ] En Sandbox, créer un paiement contrôlé depuis un compte test et conserver la référence fournisseur ainsi que les réponses expurgées des secrets.
- [ ] Vérifier qu’un callback réel atteint l’Edge Function puis crée une trace dans `payment_webhooks`.
- [ ] Prouver la chaîne callback → validation serveur → paiement → commande → fulfillment.
- [ ] Rejouer exactement le même événement et démontrer qu’il ne crée ni double paiement, ni double commande, ni double mouvement de wallet.
- [ ] Tester les réponses fournisseur réussies, refusées, en attente, invalides, répétées, hors ordre et en timeout/réseau incertain.
- [ ] Tester un payout Sandbox jusqu’à un état final cohérent, avec référence fournisseur et réponse enregistrée; `reconciliation_pending` ne doit jamais être présenté comme un paiement réussi.
- [ ] Tester l’idempotence du callback payout et de la procédure de réconciliation.
- [ ] Vérifier l’état des transactions incertaines avant toute nouvelle tentative et démontrer qu’aucun double paiement ne peut être initié.
- [ ] Établir les procédures opératoires pour les callbacks absents, l’état fournisseur inconnu, les références manquantes et les erreurs de rapprochement.
- [ ] Ne pas activer FeexPay Live avant validation métier, financière, sécurité et exploitation.

**Critère de sortie :** preuves reproductibles de succès, échec, répétition et réconciliation, en Sandbox avec données de test.

### Porte 5 — Parcours E2E et logistique

**Objectif :** tester les transitions réelles avec des rôles distincts, pas seulement des fonctions isolées.

- [ ] Exécuter un parcours complet avec comptes client, vendeur, coursier et administrateur distincts.
- [ ] Parcours L1 : catalogue → panier → commande → paiement → préparation → dispatch → acceptation coursier → livraison confirmée → règlement vendeur/coursier.
- [ ] Parcours L2 : création d’une demande de colis externe, devis, paiement, dispatch, suivi et clôture.
- [ ] Parcours L3 : livraison depuis une boutique, origine correcte, devis, suivi et clôture.
- [ ] Tester recherche d’adresse, géocodage, confirmation du pin, devis Mapbox, distance, tarif et snapshot d’itinéraire.
- [ ] Tester permissions GPS, refus de localisation, coordonnées invalides, absence de réseau et reprise de session.
- [ ] Tester annulation, échec de livraison, incident, refus d’offre, absence de coursier, nouvelle tentative contrôlée et confirmation client.
- [ ] Vérifier que les statuts commande/livraison ne divergent pas et que les transitions interdites sont refusées côté serveur.
- [ ] Classer les coordonnées historiques manquantes ou `(0,0)` et les itinéraires `not_calculated`; ne pas les réparer par un backfill implicite.
- [ ] Capturer une preuve SQL minimale de chaque transition financière et logistique du parcours E2E.

**Critère de sortie :** les parcours convenus passent de bout en bout et les échecs attendus sont sûrs, visibles et récupérables.

### Porte 6 — Frontend public, compatibilité et qualité d’usage

**Objectif :** le domaine sert exactement la version testée et le parcours est compréhensible sur les appareils cibles.

- [ ] Publier en préproduction depuis le commit candidat exact.
- [ ] Vérifier par HTTP que l’index référence le nouveau bundle et que le marqueur de déploiement correspond au commit.
- [ ] Vérifier le domaine, HTTPS, DNS, headers de cache, ressources statiques, erreurs console et intégration aux bonnes clés Sandbox/Live.
- [ ] Tester les parcours sur mobiles et navigateurs pris en charge, y compris états de chargement, erreurs, reprise, accessibilité clavier et formulaires.
- [ ] Confirmer que les affichages de wallet distinguent solde disponible, en cours et réservé; vérifier que les demandes de retrait ne dépassent jamais le disponible.
- [ ] S’assurer qu’aucun frontend ne recalcule les commissions ou la répartition de livraison avec une règle divergente.
- [ ] Tester l’actualisation après paiement, retour fournisseur, livraison et mouvement du wallet.
- [ ] Faire valider les textes d’erreur, de paiement en attente, de payout en réconciliation et de confirmation de livraison.

**Critère de sortie :** build public identifié, fonctionnel, cohérent avec l’environnement et vérifié depuis le domaine cible.

### Porte 7 — Données, sauvegarde et exploitation

**Objectif :** pouvoir détecter, diagnostiquer et restaurer un incident sans bricolage de données.

- [ ] Vérifier une sauvegarde Supabase récente et réaliser un exercice de restauration contrôlé.
- [ ] Documenter les migrations appliquées, le commit correspondant et l’écart éventuel entre dépôt et schéma distant.
- [ ] Définir les alertes de disponibilité frontend/API, erreurs Edge Functions, callbacks, cron de règlement, échecs de payout et anomalies de soldes.
- [ ] Définir des seuils d’alerte et un responsable de réponse; ne pas journaliser secrets, PIN, données de carte ou informations personnelles inutiles.
- [ ] Préparer des tableaux de rapprochement : paiements, webhooks, paiements sans callback, payouts incertains, retraits, soldes et mouvements.
- [ ] Préparer des runbooks pour incident paiement, webhook absent, payout incertain, rollback de frontend, migration échouée et restauration.
- [ ] Vérifier les quotas, limites, budgets, fréquence des tâches cron, rétention des logs et capacité attendue.
- [ ] Traiter les améliorations de performance P2 de l’audit (index de clés étrangères, policies `auth.*`, tables de sauvegarde) selon le risque et les mesures, sans retarder la correction d’un P0 financier/sécurité.

**Critère de sortie :** sauvegarde/restauration démontrée, observabilité opérationnelle et procédures accessibles à l’équipe de garde.

### Porte 8 — Répétition générale et décision GO/NO-GO

- [ ] Rejouer l’ensemble du parcours de release à blanc depuis le commit candidat : CI → migration test → E2E → build → publication préproduction → vérifications HTTP.
- [ ] Vérifier que le plan de rollback restaure la version frontend précédente et que les migrations sont compatibles avec le plan de retour arrière.
- [ ] Vérifier qu’aucun P0 de l’audit ne reste ouvert : bundle public, preuve webhook, payout Sandbox, permissions `SECURITY DEFINER` et protection Auth.
- [ ] Vérifier que les règles 5/8/10, 81/19, 10 min, 24 h et retrait sur disponible ont chacune une preuve de test.
- [ ] Présenter les risques résiduels, les exceptions historiques et les limites de validation au responsable métier et à l’exploitation.
- [ ] Obtenir l’accord explicite du responsable métier, du responsable technique et du responsable financier/exploitation.
- [ ] Autoriser séparément l’activation des moyens de paiement Live et le déploiement du frontend en production.

**GO uniquement si toutes les cases bloquantes sont cochées et les preuves sont attachées au dossier de release.** Sinon, rester en Sandbox et reporter le lancement.

### Porte 9 — Lancement progressif et stabilisation

- [ ] Déployer le frontend avec un marqueur de commit et vérifier immédiatement le hash du bundle servi par le domaine.
- [ ] Ouvrir progressivement le trafic ou les parcours selon les capacités disponibles; ne pas exposer un parcours financier non testé.
- [ ] Surveiller les premiers paiements, callbacks, commandes, livraisons, règles de commission, soldes et retraits avec rapprochement rapproché.
- [ ] Définir un seuil d’arrêt automatique ou manuel en cas d’écart de montant, double mouvement, callback manquant ou hausse d’échecs.
- [ ] Ne pas corriger les historiques par SQL improvisé; toute régularisation financière doit être validée, journalisée et rapprochée.
- [ ] Tenir une revue de stabilisation après lancement, consigner les incidents et ne lancer les chantiers P2 qu’après sécurisation des flux critiques.

## 4. Conditions finales de GO

Le lancement commercial n’est autorisé que lorsque les éléments suivants sont prouvés et archivés :

1. Le domaine public sert le commit réellement testé.
2. La migration financière et ses tests passent sur une base de test/préproduction.
3. Les règles métier sont exactes et une seule source de vérité pilote les calculs actifs.
4. Les chemins paiement et payout ont été éprouvés en Sandbox, y compris webhook absent/répété, échec et réconciliation.
5. Les permissions, RLS et fonctions sensibles sont testées par rôle et les alertes critiques sont levées.
6. Le parcours E2E client → vendeur → coursier → administrateur est réussi.
7. Les données historiques incohérentes sont classées sans recalcul automatique.
8. Sauvegarde, restauration, monitoring et rollback sont opérationnels.
9. Les responsables métier, technique et financier/exploitation ont donné leur approbation explicite.

**Décision à l’instant de rédaction : NO-GO.** Le présent document organise le travail de sortie du NO-GO; il ne constitue ni une validation de conformité ni une autorisation de mise en production.

## 5. Mise à jour du 8 novembre 2026 — recette terrain planifiée

La PR #92 (`b109966` après fusion) a rendu atomique la consommation des résolutions GPS pour les devis L1/L2/L3. La CI et le workflow `master` ont été validés; les fonctions `quote-delivery`, `quote-delivery-request`, `feexpay-create-delivery-payment`, `feexpay-webhook` et la navigation live coursier ont été déployées avec succès.

Cette validation technique ne clôt pas la recette terrain. La prochaine séquence est donc explicitement planifiée ainsi :

1. **Préparation J-2/J-1 :** comptes de test séparés, appareils Android, points GPS, secrets Sandbox vérifiés, bundle public vérifié et responsables nommés.
2. **J1 GPS/cartographie :** recherche HERE, résultats contextualisés, confirmation manuelle du pin, seuil cible inférieur à 1 km, expiration et refus de réutilisation d’une résolution.
3. **J2 L1 :** Marketplace → client, devis serveur, Payin Sandbox, fulfillment, dispatch, navigation, confirmation et règlement différé.
4. **J3 L2 :** course externe A → B indépendante d’un panier Marketplace, paiement, dispatch automatique/admin, navigation et preuve de remise.
5. **J4 L3 :** boutique → client, origine boutique, absence de fallback entrepôt, séparation produit/frais de livraison, navigation et historique.
6. **J5 sécurité/régression :** rôles, RLS, double clic, session expirée, réseau interrompu, GPS désactivé, webhook rejoué et décision formelle.

### Règle sur les numéros Sandbox

Aucun numéro de téléphone FeexPay Sandbox ne doit être inventé. Avant J1, le responsable FeexPay doit confirmer par écrit les numéros ou comptes autorisés, les réseaux, les scénarios simulables et les limites de montant. La feuille de preuve utilisera les identifiants internes `SANDBOX-PAY-01`, `SANDBOX-PAY-02`, `SANDBOX-PAYOUT-01` et `SANDBOX-REPLAY-01`, auxquels seront associés les numéros réellement autorisés par le fournisseur.

Tant que cette confirmation n’existe pas, seuls les tests non financiers sont autorisés. Aucun payout `PENDING`, `processing` ou `reconciliation_pending` ne doit être relancé sans rapprochement fournisseur.

### Livrable opérationnel

Le protocole détaillé et la matrice de preuves sont dans `RAPPORT_TEST_TERRAIN_ALLIANCE_COLIS_V1_2026-11-08.md`. Chaque scénario doit contenir l’heure UTC, le compte utilisé, les identifiants métier, les coordonnées et leur précision, le tarif, les références fournisseur, les statuts local/fournisseur, les logs utiles et le résultat `PASS`, `FAIL`, `BLOCKED` ou `NOT RUN`.

### Porte Live ajoutée

Le test réel ne sera autorisé qu’après GO Sandbox signé, vérification de l’environnement FeexPay Live, configuration des webhooks Live, qualification de l’egress fixe/allowlist IP pour le payout, sauvegarde/rollback disponibles et approbation métier, technique et financière. Tout double débit, double crédit, montant incohérent, fuite de données, webhook non authentifié ou GPS attribué au mauvais utilisateur maintient automatiquement le NO-GO.

## 6. Mise à jour du 9 novembre 2026 — précision locale, pin Mapbox et dispatch global

Cette mise à jour remplace les hypothèses précédentes concernant la recherche locale et le dispatch. Elle décrit ce qui est effectivement appliqué en production, sans constituer une certification GO.

### 6.1 Éléments livrés et vérifiés

- [x] **POI local Abidjan :** migration `20261109001000_local_points_of_interest.sql` appliquée en production. La table contient actuellement quatre repères vérifiés : Gare d’Abobo, Université Félix Houphouët-Boigny, CHU de Yopougon et Marché de Bracodi.
- [x] **Recherche locale prioritaire :** la fonction `search_local_points_of_interest` recherche les noms, alias, communes, quartiers et catégories avant le fallback HERE. La résolution serveur reste obligatoire avant devis ou commande.
- [x] **Reverse geocoding de proximité :** migration `20261109002000_nearest_local_poi_lookup.sql` appliquée. Un clic situé dans un rayon de 200 mètres d’un POI actif peut afficher le repère local vérifié; les coordonnées réellement cliquées restent conservées pour l’opération.
- [x] **Synchronisation pin → adresse :** un clic ou déplacement tactile met à jour latitude/longitude, invalide la résolution précédente, lance le reverse geocoding et réinjecte l’adresse dans la barre de recherche. Les réponses asynchrones obsolètes sont ignorées.
- [x] **Libellé visible Mapbox :** la pin affiche désormais un popup synchronisé avec l’adresse courante dans Checkout, L2 et L3.
- [x] **Dispatch sans plafond artificiel :** migration `20261109003000_restore_global_dispatch_no_distance_cap.sql` appliquée. Le serveur choisit le coursier disponible le plus proche parmi tous les coursiers éligibles; aucune limite de 10 km n’est appliquée.
- [x] **Présence GPS autoritative :** le dispatch exige une présence en ligne, disponible, avec position et heartbeat datant de moins de 2 minutes; la précision GPS est conservée et plafonnée à 10 km pour l’éligibilité technique.
- [x] **Rotation des offres :** une seule offre active est créée à la fois et expire après exactement 180 secondes avant de permettre le passage au coursier suivant.
- [x] **Preuve de production :** la livraison `a1ced8d8-f009-4126-8c34-ff9bbc358ea3` a reçu une offre active à 12,449 km après suppression du plafond de 10 km, démontrant que le dispatch global est exécuté par le serveur.
- [x] **Publication frontend et Edge Functions :** commit `d36d576dbc76197269fccc758be83c8ffd205380` publié sur `master`; build frontend, lint, type-check Deno, navigation live et déploiement des Edge Functions sont passés au vert.

### 6.2 Points encore non certifiés

- [ ] Tester réellement sur Android le clic tactile, le déplacement de pin, l’affichage du libellé, le reverse geocoding et la confirmation du point dans Yopougon, Cocody et Abobo.
- [ ] Vérifier sur appareils réels que le navigateur/PWA conserve le heartbeat GPS lorsque l’écran est verrouillé, lorsque l’onglet passe en arrière-plan et après reprise réseau.
- [ ] Vérifier qu’une notification push de course est effectivement reçue par le coursier et qu’il peut accepter ou refuser l’offre dans les 180 secondes.
- [ ] Vérifier la rotation automatique après expiration ou refus, avec un second coursier réellement disponible.
- [ ] Vérifier l’affichage temps réel de l’itinéraire Mapbox dans le tableau coursier et le tableau administrateur pendant le déplacement.
- [ ] Contrôler les RLS, privilèges `SECURITY DEFINER` et alertes Supabase Advisor restantes, en particulier autour de `location_resolutions`, des POI et du dispatch.
- [ ] Compléter les preuves E2E L1/L2/L3 avec des comptes séparés et archiver les résultats dans le rapport de recette terrain.
- [ ] Ne pas considérer la présence d’une offre SQL comme une preuve de réception push, d’acceptation coursier ou de livraison terminée.

### 6.3 Ordre impératif de la prochaine validation

1. **PWA/cache :** ouvrir la version servie depuis le domaine public, confirmer le bundle Mapbox et vérifier que le service worker versionné élimine les anciens bundles.
2. **Carte et précision :** tester les POI locaux, les clics tactiles, les déplacements de pin, les résultats HERE de fallback et la confirmation serveur.
3. **Présence GPS :** connecter un coursier Android, autoriser la position précise, vérifier `last_seen_at`, latitude, longitude, `accuracy_m` et `is_available` en base pendant au moins cinq minutes.
4. **Dispatch :** créer une course de test, vérifier l’offre initiale, la notification push, l’acceptation, le refus, l’expiration à 180 secondes et la rotation.
5. **Itinéraire live :** vérifier les mises à jour de position et de route dans les tableaux coursier et administrateur.
6. **Régression :** exécuter L1, L2 et L3; pour L2/L3, parcourir les écrans distincts collecte → livraison → contacts → devis, vérifier que les confirmations de résolution serveur sont présentes avant création du brouillon, puis tester un devis refusé et son retry sur le même brouillon. Aucun test de paiement réel ou de payout ne doit être ajouté à cette séquence sans réouverture de la Porte 4.
7. **Décision :** classer chaque scénario `PASS`, `FAIL`, `BLOCKED` ou `NOT RUN`; maintenir NO-GO dès qu’un scénario critique est bloqué ou non prouvé.

### 6.4 Statut actualisé des portes

- **Porte 0 — périmètre et responsables :** ouverte; validation métier et responsables formellement à archiver.
- **Porte 1 — build et livraison :** partiellement validée pour le commit `d36d576`; vérification du domaine Cloudflare Pages et du rollback encore à documenter.
- **Porte 2 — règles financières :** non traitée dans ce chantier, conformément à la consigne de préserver le paiement; reste bloquante pour le GO commercial.
- **Porte 3 — sécurité et permissions :** ouverte; Advisor, RLS et fonctions sensibles restent à revalider.
- **Porte 4 — paiements et payouts :** ouverte et volontairement hors périmètre actif; aucune preuve Sandbox/Live supplémentaire n’est acquise ici.
- **Porte 5 — E2E logistique :** préparation technique renforcée, mais recette Android et preuve de bout en bout encore manquantes.
- **Porte 6 — frontend public :** build et CI validés; validation depuis le domaine public, cache PWA et appareils réels à confirmer.
- **Porte 7 — exploitation :** ouverte; monitoring, sauvegarde/restauration et runbooks à prouver.
- **Porte 8 — décision GO/NO-GO :** NO-GO maintenu jusqu’à la clôture des portes bloquantes.

**Décision de release au 9 novembre 2026 : NO-GO contrôlé.** Le code cartographique et le dispatch serveur sont publiés et techniquement validés, mais la plateforme ne doit pas être déclarée prête pour la production commerciale avant la recette Android, la preuve push/acceptation/rotation et la clôture des portes sécurité, paiement et exploitation.

## 7. Correctif UX course et devis — 9 novembre 2026

- [x] **Diagnostic en lecture seule :** les journaux Edge de production montrent des réponses `422` Android à `quote-delivery-request` le 9 novembre vers 20:16–20:17 UTC. Deux demandes L2 sont restées en `draft`, sans devis enregistré ni frais calculés. Les logs ne contiennent pas le corps JSON de la réponse : le garde métier exact ne peut donc pas être affirmé à partir de ces seules traces. Aucun paiement n’a été lancé ni aucune donnée historique modifiée pendant l’audit.
- [x] **Message d’erreur exploitable :** le frontend lit et traduit le JSON de refus des Edge Functions au lieu d’afficher « Edge Function returned a non-2xx status code ». Les cas d’absence/expiration de résolution, confirmation manquante, précision GPS insuffisante, géocodage de confiance faible et itinéraire introuvable disposent de consignes françaises.
- [x] **Garde client avant création du brouillon :** une course L2/L3 ne peut pas demander un devis tant que les deux points n’ont pas une résolution serveur et une confirmation valide. Cela empêche de créer un nouveau brouillon lorsqu’une résolution de point manque.
- [x] **Reprise sans duplication :** après création du brouillon, un retry de devis conserve et réutilise le même identifiant; le client ne recrée plus une demande à chaque tentative. Les exceptions réseau libèrent l’état de chargement.
- [x] **Garde anti-double-débit :** si FeexPay confirme le paiement mais que la création opérationnelle de la course reste en reprise technique, aucun bouton de l’écran ne rappelle l’initiation de paiement; l’interface invite à consulter le suivi ou le support.
- [x] **UX multi-écran :** mode A→B ou Boutique→Client, collecte/boutique, livraison, contacts et devis/paiement sont désormais des écrans successifs avec progression, retour et résumé des points. La règle de paiement et le dispatch restent inchangés.
- [x] **Validation locale :** `npm run lint` et `npm run build` réussis avec Node `v24.22.0`; le build annonce 22 assets versionnés. Aucun changement Edge Function, migration Supabase ou modification de règle financière n’est inclus dans ce correctif.
- [ ] **Recette terrain Android :** refaire les parcours L2 et L3 et confirmer sur appareil qu’un 422 affiche son motif traduit, que le retry réutilise le même brouillon et qu’aucun paiement n’est créé avant confirmation explicite du tarif.
- [ ] **NO-GO conservé :** le déploiement web est vérifié, mais la cause métier exacte des 422 observés n’a pas pu être extraite des anciens logs; la recette Android et les portes de production déjà listées restent obligatoires.

### 7.1 Preuve de publication — commit `615134b` (9 novembre 2026)

- [x] Le run GitHub Actions `42696377908` est terminé en succès : frontend, déploiement navigation coursier et déploiement des endpoints L2/L3.
- [x] Le marqueur public Cloudflare retourne HTTP 200 et identifie exactement `615134bbba2423f06344b0d1fadea8deb7f184d1` sur `master`.
- [x] Le service worker public référence 20 assets JavaScript versionnés; les 20 retournent HTTP 200. Le wizard, les messages d’erreur traduits et l’absence du bouton de nouvel appel de paiement après paiement confirmé ont été vérifiés dans les bundles servis.
- [ ] Les parcours réels L2/L3 sur Android restent à exécuter par l’équipe terrain; cette vérification HTTP ne certifie pas le comportement sur appareil.
