# Design Doc — Platform MCP Server

**Statut** : Draft
**Complémentaire de** : multi-tenant-platform, golden-path-portal

## 1. Contexte et problème

`multi-tenant-platform` et `golden-path-portal` exposent leur état à
travers plusieurs interfaces distinctes : `kubectl`, l'UI ArgoCD,
Prometheus/Grafana, le catalogue du portail. Pour répondre à une question
simple ("l'error budget de team-a est-il correct ?"), il faut savoir
laquelle de ces interfaces interroger et avec quelle syntaxe exacte.

**Objectif** : exposer l'état de la plateforme via le **Model Context
Protocol (MCP)**, pour qu'un agent IA (Claude ou tout autre client MCP)
puisse répondre à des questions sur la plateforme en langage naturel, en
interrogeant directement les bonnes sources plutôt que de dépendre d'un
humain qui connaît la bonne commande `kubectl`/`promql` à taper.

## 2. Pourquoi MCP plutôt qu'une API REST custom

MCP est un protocole standard, déjà supporté par Claude Desktop et un
nombre croissant d'outils. Construire une API REST custom aurait résolu
le même problème techniquement, mais aurait nécessité de construire aussi
le client qui la consomme. MCP fournit gratuitement l'intégration avec
des clients existants — l'investissement se concentre sur la logique
métier (quels tools exposer), pas sur l'infrastructure de communication.

## 3. Décision de scope : read-only pour la v1

Tous les tools exposés sont des **lectures seules** (`list`, `get`) —
aucun tool ne modifie l'état du cluster (pas de `trigger_chaos`,
`scale_deployment`, `delete_tenant`...).

**Raisonnement** : donner à un agent IA la capacité d'agir sur un cluster
de production est une décision de sécurité à part entière (quelle
confirmation humaine ? quel scope de permissions ? quel audit trail ?),
qui mérite sa propre conception plutôt que d'être ajoutée par défaut
parce que "ce serait pratique". La v1 se concentre sur la valeur
immédiate — obtenir des réponses — sans ouvrir cette surface de risque.
Voir ADR-0001.

## 4. Tools exposés

| Tool | Rôle | Source |
|---|---|---|
| `list_tenants` | Liste les namespaces tenants de la plateforme | API Kubernetes (`kubectl get ns`) |
| `get_tenant_pods` | État des pods d'un tenant (statut, redémarrages) | API Kubernetes |
| `get_tenant_slo` | Disponibilité, error budget, latence p95 d'un tenant | Recording rules Prometheus |
| `list_argocd_applications` | Statut sync/santé de toutes les Applications | API Kubernetes (CRD ArgoCD) |
| `get_chaos_schedules` | Expériences de chaos actives d'un tenant | API Kubernetes (CRD Chaos Mesh) |
| `list_catalog_services` | Services enregistrés sur le golden-path-portal | `catalog.json` |

## 5. Architecture

Le serveur tourne en local (transport stdio, le mode standard pour une
intégration Claude Desktop), et s'appuie sur les mêmes accès que
l'utilisateur humain : `kubectl` configuré localement, et Prometheus
accessible via port-forward. Pas de credentials séparés à gérer pour la
v1 — le serveur MCP hérite du contexte `kubectl` déjà en place.

## 6. Ce que ça démontre (angle recrutement)

- Compréhension du protocole MCP et de son cas d'usage réel, pas juste un
  buzzword ajouté au CV
- Décision de sécurité explicite et documentée (read-only) plutôt qu'une
  intégration IA non réfléchie
- Réutilisation cohérente de l'infra existante (les mêmes recording
  rules Prometheus, les mêmes CRD Chaos Mesh) plutôt qu'un système parallèle

## 7. Prochaine étape naturelle (hors scope v1)

Une v2 pourrait exposer des tools d'écriture avec confirmation humaine
obligatoire (pattern similaire à Claude Code : proposer l'action, attendre
validation explicite avant exécution) — par exemple
`suspend_chaos_experiment` en cas d'incident réel. Non implémenté ici pour
rester dans le scope read-only assumé de l'ADR-0001.
