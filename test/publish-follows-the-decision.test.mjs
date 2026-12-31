// The publish follows the person's decision (cinatra-ai/cinatra#3745, the
// pack's side).
//
// A run of this agent creates a public page on a connected WordPress site on a
// person's behalf. The platform serves a send or publish tool of a run only
// with the person's recorded decision on that run's action. This suite pins the
// two things the FLOW itself owes that rule, over cinatra/oas.json and
// package.json:
//
//   1. The post reaches the site in two steps only (cinatra-ai/cinatra#6394):
//      the draft step creates it as a draft, and the publish step makes that
//      draft public. Each is reached only through the steps in front of it. No step is a way round it; the one
//      step that branches is the check of the review's answer, in front of the
//      read of the words, and its other branches only fail the run (a run_refuse
//      step, then a closing message); no other
//      step names a tool of the WordPress connector, and no step names a tool
//      the platform holds for a decision by its name.
//   2. The person's decision stands in front of the page, in the form the pack
//      holds it: either the step declares that it publishes and the
//      application asks on its own card before the step runs, or the step's
//      recipe asks first on the pack's own confirmation screen. The step
//      reaches the site through the host's own tool service, by the two tool
//      names listed below, and the manifest consumes both.
//
// The pack's flow does not evaluate the decision itself, so there is no road
// of its own to keep: the flow and the platform's hold are the two halves.
//
// The pins hold at the base: they guard it. Each test names the change that
// turns it red.
//
// Known limits
//   - A tool name is read as a snake_case word (it has an underscore) or as a
//     name followed directly by "(" in the call data of an ApiNode step. A
//     tool named by one plain word with no parenthesis is not seen.
//   - SITE_TOOLS is the list of the connector's tools the publish step names.
//     A step that names another tool of the connector, for example a tool
//     that writes to the site on its own, changes this list in the same
//     commit.
//   - OUTWARD below is a copy of the platform's list of the tools it holds
//     for a decision by their names. It is a change detector: when the
//     platform changes its list, this one is changed in the same commit.
//   - This package's own CI runs this suite, because its manifest names no
//     package of the application; with such a peer that CI would skip it.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, test } from "vitest";

const root = new URL("../", import.meta.url);
const readJson = (rel) => JSON.parse(readFileSync(fileURLToPath(new URL(rel, root)), "utf8"));
const oas = readJson("cinatra/oas.json");
const manifest = readJson("package.json");

const steps = oas.$referenced_components ?? {};
const refOf = (r) => r?.$component_ref;
const edges = (oas.control_flow_connections ?? []).map((e) => ({
  from: refOf(e.from_node),
  to: refOf(e.to_node),
  branch: e.from_branch,
}));
const into = (id) => edges.filter((e) => e.to === id);
const outOf = (id) => edges.filter((e) => e.from === id);

const START = "start";
const GATHER_REVIEW = "gather_review_target";
const REVIEW = "review_post";
const READ_RECORD = "read_post_record";
const ANSWER_WRAP = "review_answer_wrap";
const ANSWER_CHECK = "review_answer_check";
const ANSWER_BRANCH = "review_answer_branch";
const READ_TEXT = "read_post_text";
const TITLE_WRAP = "post_title_wrap";
const TITLE = "post_title";
const TITLE_BRANCH = "title_branch";
const WRITE_HTML = "write_post_html";
const CREATE = "create_draft";
const DRAFT_WRAP = "draft_check_wrap";
const DRAFT_CHECK = "draft_check";
const DRAFT_BRANCH = "draft_branch";
const PUBLISH = "publish";
const SITE_WRAP = "published_site_wrap";
const SITE = "published_site";
const WRITE_BACK = "write_address";
const END = "end";
const CHAIN = [
  START,
  GATHER_REVIEW,
  REVIEW,
  READ_RECORD,
  ANSWER_WRAP,
  ANSWER_CHECK,
  ANSWER_BRANCH,
  READ_TEXT,
  TITLE_WRAP,
  TITLE,
  TITLE_BRANCH,
  WRITE_HTML,
  CREATE,
  DRAFT_WRAP,
  DRAFT_CHECK,
  DRAFT_BRANCH,
  PUBLISH,
  SITE_WRAP,
  SITE,
  WRITE_BACK,
  END,
];
// The closing messages of a review that approved no revision: each ends the run.
const ENDINGS = [
  "review_not_approved",
  "review_approved_other_artifact",
  "post_under_review_missing",
  "post_record_missing",
  "review_names_no_revision",
  "draft_not_created",
  "draft_unconfirmed",
];
// The branching step in front of each refusal: the check of the review's answer,
// or, for a site answer that is not a confirmed draft, the branch behind the
// flow's check of that answer.
const BRANCH_OF = (id) => (id.startsWith("draft_") ? DRAFT_BRANCH : ANSWER_BRANCH);
// The one refusal whose sentence names values of the run (the reported status
// and id); its closing message says the same without them.
const NAMED_REFUSAL = "draft_unconfirmed";
// In front of each closing message, the step that fails the run with that
// message's sentence through the host's run_refuse (cinatra#5107); the closing
// message behind it runs only if that call ever answers success.
const REFUSALS = ENDINGS.map((id) => `refuse_${id}`);
const REFUSAL_OF = (id) => `refuse_${id}`;

// The tools of the WordPress connector the publish step names, and no other step.
const SITE_TOOLS = ["wordpress_site_tool_write", "wordpress_site_tools_list"];

// The tools the platform holds for the person's recorded decision on a run, by name.
const OUTWARD = [
  "agent_creation_request_decide",
  "agent_creation_request_propose",
  "agent_creation_request_retry_publish",
  "agent_registry_publish",
  "agent_run_resume",
  "agent_source_publish",
  "approvals_decide",
  "artifact_source_publish",
  "blog_post_publish_linkedin_publish",
  "email_outreach_send_initial_cancel",
  "email_outreach_send_initial_start",
  "email_outreach_send_test_start",
  "email_outreach_system_jobs_initial_send_run",
  "email_outreach_system_process_due_follow_ups",
  "email_send",
  "email_test_delivery_run_send",
  "gmail_email_send",
  "linkedin_post_publish",
  "permissions_members_invite",
  "skill_source_publish",
  "social_media_publish",
];

const TEMPLATE = /\{\{[\s\S]*?\}\}|\{#[\s\S]*?#\}/g;
const SNAKE_NAME = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;
const CALLED_NAME = /\b([A-Za-z_][A-Za-z0-9_]*)\(/g;

function stringsOf(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsOf(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) stringsOf(v, out);
  return out;
}

/** Every tool-shaped name in a step's call data, template slots and comments left out. */
function namesIn(step) {
  const names = new Set();
  for (const raw of stringsOf(step.data ?? {})) {
    const text = raw.replace(TEMPLATE, " ");
    for (const m of text.matchAll(SNAKE_NAME)) names.add(m[0]);
    for (const m of text.matchAll(CALLED_NAME)) names.add(m[1]);
  }
  if (typeof step.data?.tool === "string") names.add(step.data.tool);
  return [...names].sort();
}

const apiSteps = () => Object.entries(steps).filter(([, c]) => c.component_type === "ApiNode");
const isModelStep = (c) => /\/api\/llm-bridge$/.test(c.url ?? "");
const publish = steps[PUBLISH];

// ---------------------------------------------------------------------------
// 1. One step creates the page, and it is reached only through the steps in front of it
// ---------------------------------------------------------------------------

test("the flow is the one chain of steps this suite names, whose branches only end the run or go on along the chain, with no nested flow (red: a step added or removed, an edge around the publish step, another branching step or branch, a nested flow or a second pause)", () => {
  const nodeIds = (oas.nodes ?? []).map(refOf);
  expect([...nodeIds].sort()).toEqual([...CHAIN, ...REFUSALS, ...ENDINGS].sort());
  expect(Object.keys(steps).sort()).toEqual([...CHAIN, ...REFUSALS, ...ENDINGS].sort());
  expect(refOf(oas.start_node)).toBe(START);
  const offChain = [...REFUSALS, ...ENDINGS];
  const chainEdges = edges.filter((e) => !offChain.includes(e.to) && !offChain.includes(e.from));
  expect(chainEdges.map((e) => `${e.from}>${e.to}`)).toEqual(CHAIN.slice(1).map((id, i) => `${CHAIN[i]}>${id}`));
  expect(chainEdges.filter((e) => e.branch !== undefined)).toEqual([
    { from: ANSWER_BRANCH, to: READ_TEXT, branch: "approved" },
    { from: TITLE_BRANCH, to: WRITE_HTML, branch: "default" },
    { from: DRAFT_BRANCH, to: PUBLISH, branch: "draft" },
  ]);
  // Every other branch of the check goes to a step that fails the run with the
  // closing message's sentence, then to that closing message, which goes only
  // to the end.
  expect(outOf(ANSWER_BRANCH).filter((e) => e.to !== READ_TEXT).map((e) => e.to).sort()).toEqual(
    ENDINGS.filter((id) => BRANCH_OF(id) === ANSWER_BRANCH).map(REFUSAL_OF).sort(),
  );
  expect(outOf(TITLE_BRANCH)).toEqual([
    { from: TITLE_BRANCH, to: WRITE_HTML, branch: "default" },
    { from: TITLE_BRANCH, to: REFUSAL_OF("draft_not_created"), branch: "missing" },
  ]);
  expect(outOf(DRAFT_BRANCH)).toEqual([
    { from: DRAFT_BRANCH, to: PUBLISH, branch: "draft" },
    { from: DRAFT_BRANCH, to: REFUSAL_OF("draft_not_created"), branch: "default" },
    { from: DRAFT_BRANCH, to: REFUSAL_OF("draft_unconfirmed"), branch: "unconfirmed" },
  ]);
  for (const id of ENDINGS) {
    const refusal = REFUSAL_OF(id);
    expect(steps[refusal].component_type, refusal).toBe("ApiNode");
    expect(steps[refusal].data.tool, refusal).toBe("run_refuse");
    if (id === NAMED_REFUSAL) {
      expect(steps[refusal].data.input.sentence, refusal).toMatch(/\{\{ statusShown \}\}[^]*\{\{ idShown \}\}/);
      expect(steps[id].message, id).toMatch(/may already be visible on the site/);
    } else {
      expect(steps[refusal].data.input, refusal).toEqual({ sentence: steps[id].message });
    }
    // A post without a title ends as a draft that was not created does.
    expect(into(refusal).map((e) => e.from), refusal).toEqual(
      id === "draft_not_created" ? [TITLE_BRANCH, BRANCH_OF(id)] : [BRANCH_OF(id)],
    );
    expect(outOf(refusal), refusal).toEqual([{ from: refusal, to: id, branch: undefined }]);
    expect(steps[id].component_type, id).toBe("OutputMessageNode");
    expect(into(id).map((e) => e.from), id).toEqual([refusal]);
    expect(outOf(id), id).toEqual([{ from: id, to: END, branch: undefined }]);
  }
  expect(
    Object.entries(steps)
      .filter(([, c]) => c.component_type === "BranchingNode")
      .map(([id]) => id),
    "the three branching steps",
  ).toEqual([ANSWER_BRANCH, TITLE_BRANCH, DRAFT_BRANCH]);
  const odd = Object.values(steps).filter((c) => ["FlowNode", "Flow", "ParallelFlowNode"].includes(c.component_type));
  expect(odd).toEqual([]);
  // The one pause is the review in front of the read (review-before-publish.test.mjs).
  expect(
    Object.entries(steps).filter(([, c]) => c.component_type === "InputMessageNode").map(([id]) => id),
  ).toEqual([REVIEW]);
  expect(steps[START].component_type).toBe("StartNode");
  expect(steps[END].component_type).toBe("EndNode");
});

test("the publish step is reached only from the draft branch behind the flow's check of the draft step's answer, which is reached only from the HTML step, which is reached only through the read of the pinned words and the title step behind it; the three are the only model steps, and only the draft and publish steps write (red: a second way into the publish or draft step, a fourth model step, or a writing HTML step)", () => {
  expect(into(PUBLISH)).toEqual([{ from: DRAFT_BRANCH, to: PUBLISH, branch: "draft" }]);
  expect(into(DRAFT_BRANCH).map((e) => e.from)).toEqual([DRAFT_CHECK]);
  expect(into(DRAFT_CHECK).map((e) => e.from)).toEqual([DRAFT_WRAP]);
  expect(into(DRAFT_WRAP).map((e) => e.from)).toEqual([CREATE]);
  expect(into(CREATE).map((e) => e.from)).toEqual([WRITE_HTML]);
  expect(into(WRITE_HTML).map((e) => e.from)).toEqual([TITLE_BRANCH]);
  expect(into(TITLE_BRANCH).map((e) => e.from)).toEqual([TITLE]);
  expect(into(TITLE).map((e) => e.from)).toEqual([TITLE_WRAP]);
  expect(into(TITLE_WRAP).map((e) => e.from)).toEqual([READ_TEXT]);
  expect(outOf(WRITE_HTML).map((e) => e.to)).toEqual([CREATE]);
  expect(outOf(CREATE).map((e) => e.to)).toEqual([DRAFT_WRAP]);
  expect(outOf(PUBLISH).map((e) => e.to)).toEqual([SITE_WRAP]);
  expect(into(SITE_WRAP).map((e) => e.from), "the site is read only behind the publish step").toEqual([PUBLISH]);
  expect(into(SITE).map((e) => e.from)).toEqual([SITE_WRAP]);
  expect(into(WRITE_BACK).map((e) => e.from), "the write-back follows only the reading of the site").toEqual([SITE]);
  expect(apiSteps().filter(([, c]) => isModelStep(c)).map(([id]) => id).sort()).toEqual([CREATE, PUBLISH, WRITE_HTML].sort());
  expect(steps[WRITE_HTML].metadata?.cinatra?.riskClass).toBe("read_only");
  expect(steps[WRITE_HTML].metadata?.cinatra?.publishes).toBe(false);
  for (const step of [steps[CREATE], publish]) {
    expect(step.component_type).toBe("ApiNode");
    expect(step.metadata?.cinatra?.riskClass).toBe("write");
  }
});

test("only the draft and publish steps name a tool of the WordPress connector, and each names the tools of SITE_TOOLS alone; no step names a tool the platform holds by its name (red: a connector tool named by any other step or another connector tool named by either step, or a held tool named by any step)", () => {
  for (const [id, step] of apiSteps()) {
    const names = namesIn(step);
    expect(names.filter((name) => name.startsWith("wordpress_")), id).toEqual([CREATE, PUBLISH].includes(id) ? SITE_TOOLS : []);
    expect(names.filter((name) => OUTWARD.includes(name)), id).toEqual([]);
  }
});

test("the steps around the publish step are the host's own reads (the read of the approved revision included) and the write-back, none of them a send or a publish, and no step runs package code (red: another tool or another passthrough step)", () => {
  const tools = Object.fromEntries(
    apiSteps()
      .filter(([, c]) => !isModelStep(c))
      .map(([id, c]) => [id, c.data?.tool]),
  );
  expect(tools).toEqual({
    [GATHER_REVIEW]: "artifacts_get",
    [READ_RECORD]: "artifacts_get",
    [READ_TEXT]: "artifact_content_read",
    [WRITE_BACK]: "objects_update",
    ...Object.fromEntries(REFUSALS.map((id) => [id, "run_refuse"])),
  });
  for (const id of [GATHER_REVIEW, READ_RECORD, READ_TEXT, ...REFUSALS]) {
    expect(steps[id].metadata.cinatra.riskClass).toBe("read_only");
  }
  // No step runs the pack's code: the pack declares no tool module, and the
  // check of the review's answer is made of flow steps.
  expect(
    Object.entries(steps).filter(([, c]) => c.data?.tool === "extension_tool").map(([id]) => id),
    "no step runs package code",
  ).toEqual([]);
  expect(Object.hasOwn(manifest.cinatra, "tools"), "no tool module is declared").toBe(false);
});

// ---------------------------------------------------------------------------
// 2. The decision stands in front of the page
// ---------------------------------------------------------------------------

const recipe = () => String(publish.data?.system ?? "");

test("the person's decision stands in front of the page, held by the application or asked by the step's own screen (red: neither form, both forms at once, or the confirmation after the site call)", () => {
  const cinatra = publish.metadata.cinatra;
  const hitl = oas.metadata?.cinatra?.hitlScreens;
  if (cinatra.publishes === true) {
    // The application holds the run in front of this step and asks on its own
    // card; the recipe asks nothing and the pack names no screen of its own.
    expect(Array.isArray(cinatra.publishRows)).toBe(true);
    expect(cinatra.publishRows.length).toBeGreaterThanOrEqual(1);
    expect(cinatra.publishRows.length).toBeLessThanOrEqual(4);
    expect(recipe()).not.toMatch(/INTERRUPT/);
    expect(hitl ?? []).toEqual([]);
    return;
  }
  expect(cinatra.publishes).toBeUndefined();
  expect(cinatra.publishRows).toBeUndefined();
  expect(Array.isArray(hitl) && hitl.length === 1).toBe(true);
  expect(recipe()).toMatch(/INTERRUPT/);
  const confirmation = recipe().search(/^### Step \d+ — the confirmation/m);
  const create = recipe().search(/^### Step \d+ — create the page/m);
  expect(confirmation).toBeGreaterThan(0);
  expect(create).toBeGreaterThan(confirmation);
});

// The kinds of the application's built-in tools that a step's list may name
// (STEP_BUILTIN_TOOL_TYPES in core's packages/llm/src/index.ts; cinatra-ai/cinatra#6431).
// They are not named in a step's text: `shell` is the skill tool, and
// `container_skills` is the same skill for a provider that delivers skills as
// container skills. A step that works by a skill names them in its list.
const BUILTIN_KINDS = ["container_skills", "sandbox_execution", "shell", "web_search"];
const SKILL_KINDS = ["container_skills", "shell"];

test("every model step declares a well-formed tool list, and the list is exactly the tools its call names plus, for the one step that works by a skill, the skill kinds (red: a model step with no list, an empty list, a list that holds a tool its text does not name or misses one it names, a built-in kind on a step that has no skill, a duplicate, a blank, a name with a space or a capital)", () => {
  const modelSteps = apiSteps().filter(([, c]) => isModelStep(c));
  expect(modelSteps.map(([id]) => id).sort()).toEqual([CREATE, PUBLISH, WRITE_HTML].sort());
  for (const [id, step] of modelSteps) {
    const cinatra = step.metadata?.cinatra ?? {};
    expect(Object.hasOwn(cinatra, "tools"), `${id} declares metadata.cinatra.tools`).toBe(true);
    const list = cinatra.tools;
    expect(Array.isArray(list), `${id}: the list is a list`).toBe(true);
    expect(list.length, `${id}: the list is not empty`).toBeGreaterThan(0);
    for (const name of list) {
      expect(typeof name, `${id}: an entry is text`).toBe("string");
      expect(name.trim(), `${id}: an entry is not blank`).not.toBe("");
      expect(/\s/.test(name), `${id}: ${name} holds no space`).toBe(false);
      expect(name, `${id}: ${name} is lower case`).toBe(name.toLowerCase());
    }
    expect(new Set(list).size, `${id}: no name twice`).toBe(list.length);
    // Only the HTML step works by a skill (the application delivers it by the step's agent_id).
    const kinds = id === WRITE_HTML ? SKILL_KINDS : [];
    expect(list.filter((name) => BUILTIN_KINDS.includes(name)).sort(), `${id}: the built-in kinds in the list`).toEqual(kinds);
    expect(list.includes("skill_file_read"), `${id}: the model-facing skill name does not select the skill tool`).toBe(false);
    expect([...list].sort(), `${id}: the list is exactly the tools its call names, plus its skill kinds`).toEqual(
      [...new Set([...namesIn(step), ...kinds])].sort(),
    );
  }
});

test("the publish step reaches the site through the host's own tool service, by the two tool names of SITE_TOOLS, and the manifest consumes both and depends on the connector (red: a toolbox on the step, a tool list that holds more than SITE_TOOLS, another tool name, a tool the manifest does not consume or a connector it does not depend on)", () => {
  expect(Object.hasOwn(publish.metadata.cinatra, "toolboxes")).toBe(false);
  // A list the step declares for its tool offer holds the site tools and no other.
  if (Object.hasOwn(publish.metadata.cinatra, "tools")) {
    expect([...publish.metadata.cinatra.tools].sort()).toEqual(SITE_TOOLS);
  }
  expect(namesIn(publish).filter((name) => name.startsWith("wordpress_"))).toEqual(SITE_TOOLS);
  for (const name of SITE_TOOLS) expect(recipe()).toContain(name);
  const consumed = (manifest.cinatra?.consumes ?? []).map((c) => c.primitive);
  for (const name of SITE_TOOLS) expect(consumed).toContain(name);
  expect(consumed.filter((name) => name.startsWith("wordpress_")).sort()).toEqual(SITE_TOOLS);
  const dependsOn = (manifest.cinatra?.dependencies ?? []).map((d) => d.packageName);
  expect(dependsOn).toContain("@cinatra-ai/wordpress-mcp-connector");
});

// ---------------------------------------------------------------------------
// 3. The draft first; public only on the person's decision (cinatra-ai/cinatra#6394)
// ---------------------------------------------------------------------------
//
// The application's former WordPress publishing created the post as a DRAFT
// (status "draft") and never made it public; a person did that later. The flow
// keeps that rule: the draft step sends the status draft and never a status
// that publishes, and only the publish step, which the application holds in
// front of its own card, sets the status that publishes. So without the
// person's decision on that card the post stays a draft; with it, the post is
// published.

test("without the person's decision on the second card the post is created as a draft; with it, it is published (red: the draft step publishes, the publish step is not held, or a way to the write-back passes round it)", () => {
  const draft = steps[CREATE];
  const draftRecipe = String(draft.data.system);
  // The draft step: held in front of its own (first) card, sends the status draft, never one that publishes.
  expect(draft.metadata.cinatra.publishes).toBe(true);
  expect(draftRecipe).toMatch(/and the status `draft`>/);
  expect(draftRecipe).toMatch(/Always send the status `draft` explicitly/);
  expect(draftRecipe).toMatch(/Never send `publish`, `future`, `private` or `pending`, and never a publish date\./);
  expect(draftRecipe).toMatch(/You never make the post public yourself\./);
  expect(draftRecipe).not.toMatch(/the status value that publishes/);
  // The publish step: the one step that sets the status that publishes, held in front of the second card.
  expect(publish.metadata.cinatra.publishes).toBe(true);
  expect(recipe()).toMatch(/exactly two arguments: the draft's id, draftPostId [^>]*and the status value that publishes the post publicly>/);
  expect(recipe()).toMatch(/Without that decision you never run and the post stays a draft\./);
  const setsPublish = apiSteps()
    .filter(([, c]) => /the status value that publishes/.test(JSON.stringify(c.data ?? {})))
    .map(([id]) => id);
  expect(setsPublish, "only the publish step sets the status that publishes").toEqual([PUBLISH]);
  // Every way to the public address and its write-back passes the publish step.
  expect(into(WRITE_BACK).map((e) => e.from)).toEqual([SITE]);
  expect(into(SITE).map((e) => e.from)).toEqual([SITE_WRAP]);
  expect(into(SITE_WRAP).map((e) => e.from)).toEqual([PUBLISH]);
  expect(into(PUBLISH).map((e) => e.from)).toEqual([DRAFT_BRANCH]);
  // The second card shows the draft the step makes public.
  expect(publish.metadata.cinatra.publishRows.map((r) => r.input)).toEqual(["approvedPost", "draftPostId", "draftAddress", "declineNote"]);
});

// The site's answer is checked by the flow, not by the model's own verdict
// (review of PR 86): the draft step reports the status and the id the site
// returned; a template, a jq extract and a branch decide.

const dataInto = (id) =>
  (oas.data_flow_connections ?? [])
    .filter((e) => refOf(e.destination_node) === id)
    .map((e) => `${refOf(e.source_node)}.${e.source_output}->${e.destination_input}`)
    .sort();

test("the branch in front of the second card reads the flow's check of the site's status and id, never an outcome the model step declares (red: a self-declared outcome, or a branch fed by the model step)", () => {
  expect(steps[CREATE].outputs.map((o) => o.title)).toEqual(["draftStatus", "draftPostId", "draftAddress", "summary"]);
  expect(JSON.stringify(steps[CREATE])).not.toMatch(/draftOutcome/);
  expect(dataInto(DRAFT_WRAP)).toEqual([`${CREATE}.draftPostId->draftPostId`, `${CREATE}.draftStatus->draftStatus`]);
  expect(dataInto(DRAFT_CHECK)).toEqual([`${DRAFT_WRAP}.output->text`]);
  expect(dataInto(DRAFT_BRANCH)).toEqual([`${DRAFT_CHECK}.verdict->verdict`]);
  expect(steps[DRAFT_WRAP].component_type).toBe("PluginTemplateNode");
  expect(steps[DRAFT_CHECK].component_type).toBe("PluginExtractNode");
  expect(steps[DRAFT_BRANCH].mapping).toEqual({ draft: "draft", unconfirmed: "unconfirmed" });
});

test("the draft step's recipe reports the site's status exactly and never accepts a missing status (red: \"reported no status\" counted as a draft)", () => {
  const draftRecipe = String(steps[CREATE].data.system);
  expect(draftRecipe).toMatch(/the status the site returned for the new post \u2192 `draftStatus` \(exactly as the site returned it; the empty string when it returned none\)/);
  expect(draftRecipe).toMatch(/Never write `draft` for a status the site did not return\./);
  expect(draftRecipe).not.toMatch(/reported no status/);
});

test("the second card says what Do not publish leaves on the site, because the application gives the flow no step after a declined card (red: no such row, or a row fed by the model step)", () => {
  const rows = publish.metadata.cinatra.publishRows;
  expect(rows.length).toBe(4);
  expect(rows[3]).toEqual({ label: "If you do not publish", input: "declineNote" });
  expect(dataInto(PUBLISH).filter((e) => e.endsWith("->declineNote"))).toEqual([`${DRAFT_CHECK}.declineNote->declineNote`]);
  expect(steps[DRAFT_CHECK].output_values.declineNote).toMatch(/stays on the site as a draft/);
  expect(steps[DRAFT_CHECK].output_values.declineNote).toMatch(/Running this agent again creates a second draft/);
  // No step follows a decline: the only edges out of the publish step go to the write-back.
  expect(outOf(PUBLISH).map((e) => e.to)).toEqual([SITE_WRAP]);
});
