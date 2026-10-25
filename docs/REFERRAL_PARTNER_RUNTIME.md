# Parrainage partenaires — contrat runtime R5

## Comportement attendu

Après activation administrative, la programmation est visible dans le menu et l’espace vendeur/coursier. Si le début est à venir, l’interface affiche le nom du programme et ses dates, sans encore autoriser la génération d’un code ou l’enregistrement d’un filleul. À l’heure de début, le serveur ouvre les actions et l’interface bascule automatiquement vers le programme opérable. À la date et l’heure de fin, le serveur refuse toute nouvelle opération et l’interface retire le panneau, le bandeau et l’entrée du menu.

L’horloge PostgreSQL est l’autorité. Le frontend écoute les notifications Realtime émises lors de l’activation, vérifie la fenêtre au retour au premier plan et effectue un contrôle de secours périodique. Il planifie également un rafraîchissement à la prochaine borne horaire. Les dates sont affichées en heure d’Abidjan (UTC+00), tandis que les décisions d’éligibilité sont prises côté serveur.

## Rôles et règles financières inchangées

Les comptes client, vendeur et coursier actifs peuvent être parrains. Le compte qui enregistre un code comme filleul reste un compte client actif, car la rémunération du programme est rattachée à la commission acquise sur ses commandes. La limite actuelle de cinq filleuls directs, le taux de 2 % de commission acquise et l’absence de chaîne indirecte restent inchangés.

Le bonus reste dans le ledger de parrainage existant. Cette livraison n’ajoute aucun crédit automatique de wallet, ne recalcule aucun bonus historique et ne réécrit aucune transaction passée. Les lignes d’historique restent conservées après la fermeture du programme.

## Administration

La date de fin est obligatoire, doit être strictement postérieure au début et est validée à la fois par le formulaire et par les RPC SQL. Lorsqu’un administrateur programme ou active une nouvelle campagne après l’échéance de la précédente, la RPC ferme l’ancien statut de campagne afin de libérer l’index qui garantit une campagne ouverte unique. Aucun ledger ni relation de parrainage n’est modifié par cette fermeture.

## Environnements

Ce changement concerne uniquement le fonctionnement applicatif et les RPC/RLS Supabase du parrainage. Il ne change ni le fournisseur de paiement ni les modes FeexPay Sandbox/Live, ni aucun secret ou webhook FeexPay.

## Vérification post-migration

Exécuter `supabase/tests/referral_partner_schedule.sql` sur une base migrée. Le test ne lit aucune donnée métier et ne réalise aucune écriture. La validation frontend se fait sous Node 24 avec le build et ESLint du projet.
