// Platform MCP Server — expose en lecture seule l'état de
// multi-tenant-platform et golden-path-portal via le Model Context
// Protocol. Voir docs/design-doc.md pour le contexte, et
// docs/adr/0001-read-only-v1.md pour la décision de rester read-only.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";

const execFileAsync = promisify(execFile);

// PROM_URL suppose qu'un port-forward vers Prometheus tourne déjà
// (voir README) — le serveur ne gère pas lui-même le port-forward,
// il hérite du contexte kubectl/réseau déjà en place localement.
const PROM_URL = process.env.PROM_URL || "http://localhost:9091";
const CATALOG_PATH =
  process.env.GOLDEN_PATH_CATALOG ||
  path.join(process.cwd(), "..", "golden-path-portal", "catalog.json");

async function kubectl(args) {
  try {
    const { stdout } = await execFileAsync("kubectl", args, {
      maxBuffer: 10 * 1024 * 1024,
    });
    return stdout;
  } catch (err) {
    throw new Error(`kubectl ${args.join(" ")} a échoué : ${err.message}`);
  }
}

async function promQuery(query) {
  const url = `${PROM_URL}/api/v1/query?query=${encodeURIComponent(query)}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(
      `Requête Prometheus échouée (${res.status}). Le port-forward vers Prometheus tourne-t-il sur ${PROM_URL} ?`
    );
  }
  const data = await res.json();
  return data.data.result;
}

function extractValue(series) {
  return series[0] ? parseFloat(series[0].value[1]) : null;
}

function jsonResult(obj) {
  return { content: [{ type: "text", text: JSON.stringify(obj, null, 2) }] };
}

const server = new McpServer({
  name: "platform-mcp-server",
  version: "1.0.0",
});

server.tool(
  "list_tenants",
  "Liste les namespaces tenants de multi-tenant-platform, avec leur niveau de PodSecurity applique.",
  {},
  async () => {
    const out = await kubectl([
      "get",
      "ns",
      "-l",
      "platform.io/managed-by=gitops",
      "-o",
      "json",
    ]);
    const data = JSON.parse(out);
    const tenants = data.items.map((ns) => ({
      name: ns.metadata.name,
      podSecurity:
        ns.metadata.labels["pod-security.kubernetes.io/enforce"] ||
        "non défini",
    }));
    return jsonResult(tenants);
  }
);

server.tool(
  "get_tenant_pods",
  "Liste les pods d'un tenant donne avec leur statut et leur nombre de redemarrages.",
  { tenant: z.string().describe("Nom du namespace tenant, ex: team-a") },
  async ({ tenant }) => {
    const out = await kubectl(["get", "pods", "-n", tenant, "-o", "json"]);
    const data = JSON.parse(out);
    const pods = data.items.map((p) => ({
      name: p.metadata.name,
      status: p.status.phase,
      restarts: (p.status.containerStatuses || []).reduce(
        (sum, c) => sum + c.restartCount,
        0
      ),
    }));
    return jsonResult(pods);
  }
);

server.tool(
  "get_tenant_slo",
  "Recupere la disponibilite (SLI), l'error budget restant et la latence p95 d'un tenant, via les recording rules Prometheus de multi-tenant-platform. Necessite un port-forward actif vers Prometheus.",
  { tenant: z.string().describe("Nom du namespace tenant, ex: team-a") },
  async ({ tenant }) => {
    const [availability, errorBudget, latency] = await Promise.all([
      promQuery(
        `tenant:sli_availability:ratio_rate5m{exported_namespace="${tenant}"}`
      ),
      promQuery(
        `tenant:error_budget_remaining:ratio30d{exported_namespace="${tenant}"}`
      ),
      promQuery(`tenant:sli_latency_p95:5m{exported_namespace="${tenant}"}`),
    ]);
    const avail = extractValue(availability);
    const budget = extractValue(errorBudget);
    const lat = extractValue(latency);
    return jsonResult({
      tenant,
      availability_pct: avail !== null ? (avail * 100).toFixed(2) : "no data (staleness ou aucun trafic recent)",
      error_budget_remaining_pct:
        budget !== null ? (budget * 100).toFixed(2) : "no data",
      latency_p95_seconds: lat,
    });
  }
);

server.tool(
  "list_argocd_applications",
  "Liste les Applications ArgoCD avec leur statut de synchronisation et de sante.",
  {},
  async () => {
    const out = await kubectl([
      "get",
      "applications",
      "-n",
      "argocd",
      "-o",
      "json",
    ]);
    const data = JSON.parse(out);
    const apps = data.items.map((a) => ({
      name: a.metadata.name,
      syncStatus: a.status?.sync?.status || "unknown",
      healthStatus: a.status?.health?.status || "unknown",
    }));
    return jsonResult(apps);
  }
);

server.tool(
  "get_chaos_schedules",
  "Liste les Schedule Chaos Mesh actives d'un tenant (recurrence, type d'experience).",
  { tenant: z.string().describe("Nom du namespace tenant, ex: team-a") },
  async ({ tenant }) => {
    const out = await kubectl(["get", "schedule", "-n", tenant, "-o", "json"]);
    const data = JSON.parse(out);
    const schedules = data.items.map((s) => ({
      name: s.metadata.name,
      type: s.spec.type,
      schedule: s.spec.schedule,
    }));
    return jsonResult(schedules);
  }
);

server.tool(
  "list_catalog_services",
  "Liste les services enregistres dans le catalogue du golden-path-portal.",
  {},
  async () => {
    if (!fs.existsSync(CATALOG_PATH)) {
      return jsonResult({
        error: `Catalogue introuvable à ${CATALOG_PATH}. Ajuste la variable d'environnement GOLDEN_PATH_CATALOG si golden-path-portal est ailleurs.`,
      });
    }
    const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf-8"));
    return jsonResult(catalog);
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
