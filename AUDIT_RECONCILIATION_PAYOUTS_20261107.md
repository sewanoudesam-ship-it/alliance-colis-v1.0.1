# Alliance Colis V1.1 — Réconciliation des retraits FeexPay

Date de contrôle : 7 novembre 2026  
Projet Supabase : `cyhegnomrlzdbeepfnia`

## Résultat du contrôle production

Le contrôle a été réalisé en lecture seule sur les demandes de retrait, les tentatives FeexPay et l’audit des transitions.

| Anomalie | Nombre | Montant total |
|---|---:|---:|
| Demandes `pending` sans tentative FeexPay | 3 | 8 800 FCFA |
| Tentatives `processing` / `reconciliation_pending` sans référence fournisseur | 8 | 13 330 FCFA |

Les trois demandes `pending` sont anciennes de plus de 12 heures au moment du contrôle. Elles sont réservées mais aucun appel fournisseur ne peut être réconcilié tant qu’une tentative n’est pas créée.

Les huit tentatives sans référence fournisseur ne doivent **pas** être relancées automatiquement : la réponse FeexPay peut être ambiguë et un second appel pourrait provoquer un double versement. Elles doivent être vérifiées auprès du fournisseur, puis finalisées avec une référence confirmée ou déclarées échouées selon la preuve disponible.

Un contrôle initial signalait aussi une demande `paid` sans tentative `paid`. L’inspection détaillée confirme qu’il s’agit d’un libellé d’état différent : la demande et la tentative portent la même référence fournisseur et la tentative est `successful`. Ce cas n’est donc pas un défaut financier.

## Cause technique retenue

Le parcours actuel crée d’abord la demande idempotente, puis appelle l’Edge Function `feexpay-create-payout`. Une coupure réseau, une session expirée ou une fermeture de page entre ces deux étapes laisse légitimement la demande en `pending`, sans tentative. Le RPC `start_feexpay_payout_automatic` est idempotent lorsqu’il est rappelé : il renvoie la tentative existante et ne crée pas de second appel si une tentative est déjà présente.

## Correction livrée dans cette branche

Le frontend affiche désormais l’action **« Relancer le versement »** uniquement lorsque :

- la demande appartient à l’utilisateur connecté ;
- son statut est `pending` ;
- aucune tentative FeexPay n’existe ;
- l’appel passe par le parcours automatique existant, sans nouveau retrait ni nouveau débit.

Après l’appel, l’historique et le solde sont actualisés. En cas d’incertitude, l’interface conserve le message de sécurité invitant à ne pas créer une seconde demande.

## Procédure de traitement opérationnel

1. Déployer le correctif frontend après validation CI et revue.
2. Demander aux propriétaires des trois demandes `pending` d’ouvrir leur portefeuille et d’utiliser **Relancer le versement**. L’action est protégée par le contrôle d’identité et l’idempotence backend.
3. Pour les huit tentatives actives sans référence, ne pas appeler de nouveau le payout. Récupérer d’abord le statut FeexPay par les journaux fournisseur ou le tableau de bord marchand.
4. Finaliser chaque tentative avec `successful` + référence fournisseur si le versement est confirmé, ou `failed` + motif si FeexPay confirme l’échec. Le remboursement serveur est prévu dans le chemin `failed` et est protégé contre un remboursement en double par la référence de transaction.
5. Rejouer le contrôle en lecture seule et exiger zéro `pending_without_attempt` avant l’ouverture grand public.

## Décision de sécurité

Aucune écriture directe n’a été effectuée dans les tables financières pendant cet audit. Les tentatives sans référence restent gelées en réconciliation afin d’éviter un double paiement. La prochaine étape backend recommandée est un écran d’administration permettant de piloter explicitement ces cas avec preuve fournisseur, journal d’audit obligatoire et double validation pour les statuts terminaux.
