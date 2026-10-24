# Audit lecture seule — Parrainage financier Alliance Colis V1

Date de contrôle : 24 octobre 2026. Environnement contrôlé : projet Supabase Sandbox actuellement utilisé par Alliance Colis. Aucun INSERT, UPDATE, DELETE, migration ou mouvement financier n’a été exécuté pendant cet audit.

## Conclusion exécutive

Le parrainage n’existe pas encore dans le schéma Supabase : aucune table, fonction ou migration dédiée à `referral`, `sponsor`, `campaign` ou `bonus` n’a été trouvée. Les trois décisions métier sont donc cohérentes, mais elles ne sont pas encore implémentées.

La base possède déjà un socle de commissions et de wallets utilisable, mais il ne suffit pas pour satisfaire les invariants validés. En particulier, `public.commissions` ne contient pas de statut d’acquisition ou d’annulation, aucune date d’acquisition, aucun lien vers une campagne et aucune écriture de compensation. Une nouvelle couche financière dédiée doit être ajoutée sans détourner silencieusement les tables existantes.

## Constat vérifié par décision

### REF-01 — Bonus au moment de l’acquisition de la commission

**État réel : non couvert.**

La table `public.commissions` contient actuellement : `id`, `order_id`, `shop_id`, `seller_id`, `sales_count`, `commission_rate`, `sale_amount`, `commission_amount`, `created_at`. Elle ne contient pas :

- statut `acquired`, `cancelled` ou équivalent ;
- `acquired_at` ;
- `cancelled_at` et motif ;
- campagne ;
- source métier explicite distinguant vendeur/coursier ;
- montant déjà rémunéré ou compensé.

Le système ne possède donc pas aujourd’hui de fait serveur incontestable permettant de déclencher exactement 2 % au moment où la commission devient acquise.

### REF-02 — Validation automatique et contrôle des anomalies

**État réel : partiellement couvert par le socle financier, non couvert pour le parrainage.**

Points positifs existants :

- les transactions wallet disposent d’une clé d’idempotence partielle : `(wallet_id, reference_id, type)` lorsque `reference_id` n’est pas nul ;
- `scheduled_wallet_payouts` dispose d’une unicité `(wallet_id, payout_type, reference_type, reference_id)` ;
- les RPC financières sensibles sont majoritairement `SECURITY DEFINER` et plusieurs accès API sont restreints ;
- le portefeuille interdit actuellement un solde négatif par contrainte `wallets_balance_check` ;
- les retraits réservent le montant par une écriture de débit et remboursent via une contre-écriture en cas de rejet.

Manques pour le parrainage :

- aucune relation parrain/filleul ;
- aucune campagne avec plafond de cinq filleuls directs ;
- aucune unicité filleul/campagne ;
- aucune clé d’idempotence sur une commission source dédiée au bonus ;
- aucun journal des anomalies et des justificatifs ;
- aucune séparation entre bonus calculé, bonus payable et bonus payé.

### REF-03 — Annulation après paiement et compensation

**État réel : non couvert.**

Le wallet ne peut pas devenir négatif, ce qui est compatible avec l’interdiction de confisquer automatiquement d’autres fonds. En revanche, il n’existe pas de registre dédié pour conserver :

- la commission source annulée ;
- le bonus initial ;
- le montant compensé sur les bonus futurs ;
- le reliquat débiteur ;
- le motif et la date de l’annulation ;
- l’historique des tentatives de recouvrement.

Le mécanisme ne doit donc pas être codé par une simple mise à jour du wallet. Il doit passer par des écritures append-only et une compensation prioritaire sur les futurs bonus.

## Relations financières existantes

### Commissions

`public.commissions.order_id` référence `orders(id)` avec `ON DELETE CASCADE`. Cette suppression en cascade est incompatible avec la conservation historique obligatoire d’une commission source et de ses contre-écritures. Le futur lot devra protéger la source financière contre la suppression silencieuse, en privilégiant une référence conservée et une annulation métier.

La table n’a pas de contrainte unique sur `order_id`. L’absence de doublon devra donc être traitée par une nouvelle clé d’idempotence du registre de commission acquise, sans supposer que l’ancienne table suffit.

### Wallets

Le wallet possède un solde numérique avec contrainte `balance >= 0`. Il existe une contrainte unique sur `wallets.user_id` et des types `seller`, `courier`, `admin`, `system`. Toute conception du parrainage doit donc réutiliser le wallet existant de façon contrôlée et ne pas créer implicitement un second wallet par utilisateur.

### Transactions wallet

Les types actuellement autorisés sont `credit`, `debit`, `withdrawal`, `commission`. Le montant est strictement positif ; le sens est porté par le type. Cette structure convient aux contre-écritures, mais il faut ajouter des `reference_type` explicites et des références dédiées pour distinguer :

- bonus de parrainage calculé ;
- bonus rendu payable ;
- paiement confirmé ;
- compensation ;
- créance débiteur.

### Payouts différés

`scheduled_wallet_payouts` n’autorise actuellement que `seller` et `courier`. Il n’est pas sain d’élargir directement ce champ au parrainage sans analyser tous les workers existants. La solution la moins risquée est un registre de bonus de parrainage séparé, puis une écriture wallet uniquement au passage `payable` ou `paid` selon le contrat retenu.

## Données Sandbox observées

Les agrégats contrôlés sans données personnelles indiquent :

- `commissions` : 0 ligne ;
- `wallet_transactions` : 4 lignes ;
- `scheduled_wallet_payouts` : 4 lignes.

Cela confirme qu’aucune commission existante ne doit être recalculée ou rétroactivement rémunérée automatiquement au moment de la migration.

## Architecture recommandée pour le prochain lot

### 1. Registre des campagnes

Créer `referral_campaigns` avec : taux en base 2 %, état `draft/active/closed`, dates, plafond direct `5`, paramètres de qualification et clôture serveur.

### 2. Rattachement parrain/filleul

Créer `referral_relationships` avec : campagne, parrain, filleul, date, statut, source de rattachement et contrainte unique `(campaign_id, referred_user_id)`. Ajouter une contrainte ou fonction serveur garantissant au maximum cinq filleuls directs actifs par `(campaign_id, referrer_id)`.

Aucun mécanisme de chaîne ne doit créer de bonus indirect.

### 3. Ledger de bonus append-only

Créer un registre dédié, par exemple `referral_bonus_ledger`, contenant au minimum :

- campagne ;
- parrain ;
- filleul ;
- commission source ;
- montant source ;
- taux ;
- montant calculé ;
- montant payable ;
- montant payé ;
- montant compensé ;
- reliquat débiteur ;
- statut ;
- dates ;
- justification et métadonnées.

Ajouter une contrainte unique sur la commission source et le type d’événement pour empêcher tout double crédit.

### 4. Journal des contre-écritures

Créer un registre séparé ou une table d’événements append-only pour `bonus_created`, `bonus_payable`, `bonus_paid`, `source_cancelled`, `bonus_compensated`, `receivable_created`, `receivable_recovered`, `manual_adjustment`. Une correction doit toujours produire une contre-écriture, jamais écraser l’écriture originale.

### 5. RPC atomiques serveur

Prévoir des fonctions `SECURITY DEFINER` avec verrouillage de lignes et contrôle des rôles pour :

- rattacher un filleul ;
- clôturer une campagne ;
- reconnaître une commission acquise ;
- calculer et enregistrer le bonus 2 % ;
- compenser une annulation sur les futurs bonus ;
- créer seulement le reliquat débiteur ;
- consulter les anomalies côté admin.

Les appels frontend ne doivent jamais transmettre un montant de bonus comme vérité métier.

### 6. Intégration avec le fait source

Le déclencheur doit être branché sur le vrai événement serveur qui établit la commission acquise, pas simplement sur un écran ou un statut frontend. L’audit montre qu’il faut d’abord clarifier la création réelle de `public.commissions`, car aucune commission n’est actuellement présente dans Sandbox et aucun trigger de commission n’a été identifié dans les tables contrôlées.

## Risques à traiter avant migration de production

1. Le `ON DELETE CASCADE` de `commissions.order_id` menace la conservation historique.
2. L’absence de statut commission empêche de déterminer l’acquisition et l’annulation sans nouvelle modélisation.
3. Les tables wallet actuelles ne doivent pas être modifiées de manière rétroactive pour simuler un registre de parrainage.
4. Le plafond de cinq filleuls et l’absence de bonus indirect doivent être garantis par SQL, pas seulement par l’interface.
5. La compensation ne doit jamais rendre le wallet négatif ni débiter d’autres fonds automatiquement.
6. La clôture de campagne doit être imposée côté serveur et les historiques rester consultables.
7. La migration initiale doit être additive et sans backfill financier automatique : le Sandbox contient actuellement zéro commission.

## Décision de mise en œuvre

La prochaine intervention recommandée est un **Lot R0 — fondation de données et invariants**, en Sandbox uniquement : schéma des campagnes, relations, ledger append-only, anomalies, contraintes, RPC atomiques et tests SQL négatifs/positifs. Aucun crédit wallet réel ne doit être branché avant validation de ces invariants et identification du point serveur exact qui déclare une commission acquise.
