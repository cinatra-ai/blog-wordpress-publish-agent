// Shared readers for this package's declarations. The pack ships no runtime of
// its own — an agent's product IS its manifest and its flow — so the suites
// read those two files and assert the contract the pipeline binds against.
//
// This is a MODULE the suites import, never a suite of its own: it carries no
// `.test.` in its name, so the runner does not try to collect it, and it sits
// under `__tests__/` so the product-file rules still read it as test material
// rather than as something this package ships.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url);

export const manifest = JSON.parse(
  readFileSync(fileURLToPath(new URL("package.json", root)), "utf8"),
);
export const oas = JSON.parse(
  readFileSync(fileURLToPath(new URL("cinatra/oas.json", root)), "utf8"),
);
export const source = (rel) =>
  readFileSync(fileURLToPath(new URL(rel, root)), "utf8");

export const components = oas.$referenced_components ?? {};
export const node = (id) => components[id];
export const titles = (list) => (list ?? []).map((e) => e.title);

/** Every deterministic passthrough node, keyed by the tool it invokes. */
export function passthroughNodes() {
  const out = new Map();
  for (const [id, c] of Object.entries(components)) {
    if (c?.component_type !== "ApiNode") continue;
    if (!String(c.url ?? "").includes("/api/agents/passthrough")) continue;
    const tool = c?.data?.tool;
    if (typeof tool === "string") out.set(tool, { id, ...c });
  }
  return out;
}

/** The LLM-bridge node `id` that is a declared publishing step, or null. */
function publishingBridgeNode(id) {
  const c = components[id];
  if (c?.component_type !== "ApiNode") return null;
  if (!String(c.url ?? "").includes("/api/llm-bridge")) return null;
  if (c?.metadata?.cinatra?.publishes !== true) return null;
  return { id, ...c };
}

/**
 * The LLM-bridge orchestration node: the model step that makes the post public
 * (publish). The flow has two other model steps, read by their ids:
 * write_post_html writes the HTML and publishes nothing, and create_draft (see
 * draftNode) creates the post as a draft behind the first card
 * (cinatra-ai/cinatra#6394).
 */
export function bridgeNode() {
  return publishingBridgeNode("publish");
}

/** The LLM-bridge node that creates the post as a draft behind the first card. */
export function draftNode() {
  return publishingBridgeNode("create_draft");
}

export const consumedPrimitives = () =>
  (manifest.cinatra?.consumes ?? []).map((c) => c.primitive);

export const artifactDependencies = () =>
  (manifest.cinatra?.dependencies ?? [])
    .filter((d) => d.kind === "artifact")
    .map((d) => d.packageName);

/** The whole flow as one string — for "this name appears nowhere" assertions. */
export const oasText = () => JSON.stringify(oas);
