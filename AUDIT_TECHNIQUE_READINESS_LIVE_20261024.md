# Alliance Colis — Audit technique de préparation au Paiement Live et à l’ouverture publique

**Date :** 24 octobre 2026  
**Référence Git auditée :** `origin/master` — `c977581` (`docs: update delivery roadmap after sandbox foundations`)  
**Projet Supabase :** `cyhegnomrlzdbeepfnia`  
**Environnement déclaré :** FeexPay Sandbox  
**Décision actuelle :** NO-GO Paiement Live et ouverture grand public complète

## 1. Conclusion exécutive

Alliance Colis dispose maintenant d’un socle V1/V1.1 significatif : workflow L1/L2/L3, fulfillment par article, GPS coursier, dispatch, confirmation client QR, contrôle financier P0/P0.1, console admin, support, avis et fondation de parrainage sont présents dans Git et les migrations correspondantes sont appliquées dans Supabase.

Le système n’est toutefois pas encore certifiable pour l’argent réel. Les raisons ne sont pas principalement l’absence de fonctionnalités, mais l’absence de preuves d’exploitation contrôlée : aucun scénario complet FeexPay Sandbox n’est archivé, aucun pilote Android réel à deux coursiers n’est prouvé, le parcours L1/L2/L3 n’est pas certifié sans correction SQL, le Payout Sandbox n’est pas clôturé, les secrets Live ne sont pas vérifiés et 63 avertissements `SECURITY DEFINER` restent à classifier.

**Verdict : NO-GO.** Le site peut rester accessible pour démonstration et tests Sandbox, mais l’activation de clés Live, l’encaissement réel, les payouts réels et une ouverture marketing large sont interdits jusqu’à la fermeture des critères bloquants ci-dessous.

## 2. État réellement livré

### 2.1 Git et déploiement public

Le dernier historique `master` contient notamment :

- PR #71 : console admin professionnelle ;
- PR #72 : Support et Avis Sandbox ;
- PR #73 : fondation financière Parrainage R0 ;
- durcissement des advisors et index ;
- analytics comptables boutiques ;
- restriction des RPC payout au `service_role` ;
- historique de services unifié et file admin L2/L3.

Le domaine public répond actuellement sur `/`, `/admin` et `/reset-password`. Les bundles publics ont changé depuis le contrôle du 21 octobre, preuve que Cloudflare a propagé une version plus récente. La réponse HTTP doit être lue avec le code final après les `103 Early Hints`, car le premier statut peut être `103` avant le statut final `200`.

### 2.2 Supabase

Les migrations récentes sont présentes en production jusqu’à :

- `support_reviews_sandbox_workflows` ;
- `referral_financial_foundation_r0` ;
- `restrict_payout_rpcs_to_service_role` ;
- `admin_shop_accounting_analytics` ;
- `harden_advisor_findings_without_behavior_change` ;
- historique unifié des services et administration des courses externes.

Les tables financières et nouvelles tables métier importantes ont RLS activé : `payments`, `payment_event_history`, `payment_webhooks`, `wallet_transactions`, `feexpay_payout_attempts`, `support_tickets`, `reviews`, `referral_campaigns`, `referral_bonus_ledger` et `referral_receivables`.

### 2.3 Fondations encore inactives par conception

La production ne contient actuellement :

- aucune campagne de parrainage ;
- aucun bonus de parrainage ;
- aucune créance de parrainage ;
- aucun ticket Support ;
- aucun avis.

C’est cohérent avec une fondation Sandbox inactive. Il ne faut pas activer le parrainage avant la recette de compensation et de créance.

### 2.4 Edge Functions de paiement

Les fonctions de création Payin, webhook Payin, création payout, webhook payout, devis et routes sont actives. Les fonctions sensibles de payout sont maintenant réservées au `service_role`, ce qui est correct pour éviter une transition financière pilotée directement par le navigateur.

La présence d’une fonction active ne prouve pas que ses secrets, son shop ID, son hôte API, sa signature webhook et son environnement sont correctement configurés pour Live. Ces éléments doivent être vérifiés dans une checklist de configuration sans exposer de secrets.

## 3. Blocages critiques pour Live

### B0 — Certification FeexPay Payin Sandbox absente

Aucune preuve complète n’a été fournie pour : succès, refus, annulation, timeout, webhook rejoué, montant incohérent, référence absente et fulfillment unique.

**Risque :** commande payée deux fois, fulfillment déclenché sans confirmation, paiement bloqué ou rapprochement incomplet.

**Sortie obligatoire :** une matrice de tests avec référence, heure, statut fournisseur, statut local, webhook, historique et effet métier vérifié.

### B1 — Certification FeexPay Payout Sandbox absente

Le chemin payout est maintenant mieux protégé, mais il reste à prouver : secret webhook, rejet sans secret, succès avec référence, échec avec remboursement unique, timeout, rejeu et cohérence wallet.

**Sortie obligatoire :** aucun affichage « payé » sans référence fournisseur `SUCCESSFUL`, aucune double compensation et aucune relance aveugle après timeout.

### B2 — Allowlist d’hôtes FeexPay non clôturée

La PR #48 `fix(payments): constrain FeexPay API hosts` est encore ouverte. Elle doit être auditée, validée ou remplacée avant Live.

**Risque :** appel vers un hôte fournisseur non autorisé, erreur d’environnement Sandbox/Live ou mauvaise destination de secret.

### B3 — Parcours E2E L1/L2/L3 non certifiés

Les règles sont codées, mais la preuve opérationnelle complète n’est pas archivée.

Règles à certifier explicitement :

- L1 groupé : origine entrepôt Alliance Colis ;
- L2 : origine saisie du colis externe ;
- L3 : origine boutique émettrice ;
- aucun impact des coordonnées boutique sur une livraison L1 ;
- QR/code de confirmation déclenché uniquement par le client ;
- split financier unique ;
- fulfillment par article sans double traitement.

### B4 — Pilote Android GPS/dispatch absent

Le code de présence et de dispatch existe, mais il manque une recette avec deux appareils Android réels : permission, fraîcheur, précision, coursier occupé, distance, offre à 180 secondes, rotation, perte GPS, reprise et refus de permission.

### B5 — Revue `SECURITY DEFINER` incomplète

L’advisor Supabase observe 63 fonctions `SECURITY DEFINER` exécutables par `authenticated`. Ce nombre ne signifie pas que les 63 sont vulnérables : beaucoup sont des RPC métier authentifiées et vérifient un rôle. Il faut cependant produire une allowlist signée par fonction : appelant autorisé, vérification interne, tables touchées, effet financier, besoin réel d’exposition API.

Les fonctions admin doivent être conservées accessibles à `authenticated` uniquement si elles exécutent effectivement `is_admin_user()`. Les fonctions internes, triggers et transitions payout doivent rester hors accès navigateur.

### B6 — Protection des mots de passe compromis désactivée

L’advisor Supabase signale que la protection contre les mots de passe compromis est désactivée. Elle doit être activée avant l’ouverture grand public.

## 4. Risques importants mais non bloquants isolément

- Les métriques admin doivent toujours afficher leur périmètre temporel et leur source.
- Les écrans Avis client après livraison et modération admin restent à finaliser.
- Les pièces jointes privées et les SLA Support restent à compléter.
- Le parrainage possède une fondation financière, mais pas encore le branchement sur la commission acquise, les compensations et les créances.
- Les runbooks de rollback Cloudflare et restauration Supabase ne sont pas encore une preuve d’exploitation répétée.
- La validation publique doit utiliser le statut final HTTP, pas uniquement les `103 Early Hints`.
- La présence de l’URL publique ne doit pas être confondue avec une certification Live.

## 5. Critères de décision

### NO-GO automatique

Un seul des éléments suivants suffit à maintenir le NO-GO :

- secret Live non vérifié ou partagé dans le frontend ;
- Payin Sandbox incomplet ;
- Payout Sandbox incomplet ;
- webhook non authentifié ou non idempotent ;
- double fulfillment ou double payout possible ;
- L1 utilisant une boutique comme origine ;
- client incapable de confirmer la réception ;
- coursier pouvant clôturer directement la livraison ;
- parcours GPS non observé sur Android réel ;
- RLS ou RPC admin non testée sur quatre rôles ;
- restauration non testée ;
- rollback non documenté.

### GO conditionnel

Le GO peut être envisagé uniquement sous forme de pilote limité lorsque tous les blocages B0 à B6 sont fermés, avec plafond de volume, comptes autorisés, surveillance manuelle et désactivation instantanée documentée.

### GO grand public

Le GO grand public exige en plus : support opérationnel, conditions de remboursement publiées, politique de confidentialité et données, monitoring actif, procédure incident, capacité de rapprochement quotidien et validation des performances Android/PWA.
