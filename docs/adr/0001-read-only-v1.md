# ADR-0001 : Serveur MCP read-only pour la v1

## Statut
Accepté

## Contexte
En exposant l'état de la plateforme via MCP, il aurait été techniquement
simple d'ajouter aussi des tools d'action (suspendre une expérience de
chaos, scaler un déploiement, forcer une resync ArgoCD). C'est même
tentant : ça rendrait la démo plus impressionnante.

## Décision
La v1 n'expose que des tools de lecture (`list_*`, `get_*`). Aucune
action qui modifie l'état du cluster n'est exposée à l'agent IA.

## Conséquences

**Positives**
- Aucune surface de risque nouvelle : dans le pire cas, l'agent IA donne
  une réponse imprécise, il ne peut jamais dégrader la plateforme
- Pas besoin de concevoir un système de confirmation/audit avant de
  livrer une v1 utile
- Cohérent avec le principe déjà appliqué ailleurs dans le portfolio
  (moindre privilège — RBAC scopé par tenant, même le dashboard Chaos
  Mesh n'a accès qu'à `team-a`)

**Négatives**
- Moins spectaculaire en démo qu'un agent qui peut agir directement
- Un vrai cas d'usage opérationnel ("Claude, suspends le chaos sur
  team-a, l'error budget est bas") nécessiterait quand même l'étape
  manuelle côté humain

## Ce qui changerait la décision
Si une v2 ajoute des tools d'action, ils devraient au minimum :
- Exiger une confirmation explicite avant exécution (jamais d'action
  silencieuse)
- Être scopés au même niveau que le RBAC humain existant (pas de
  `cluster-admin` implicite pour l'agent)
- Journaliser chaque action déclenchée par l'agent, distinctement des
  actions humaines, pour l'audit

## Alternative rejetée
- Tools d'action dès la v1 avec confirmation en langage naturel
  uniquement ("Claude, es-tu sûr ?") : insuffisant comme garde-fou, une
  confirmation dans le protocole doit être structurelle (ex: un flag
  explicite, une étape séparée), pas juste conversationnelle.
