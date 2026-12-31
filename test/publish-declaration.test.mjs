// THE PUBLISHING STEP IS DECLARED, AND THE APPLICATION HOLDS THE CONFIRMATION
// (cinatra-ai/cinatra#4150).
//
// The application stops a run directly in front of every step its pack
// declares with `metadata.cinatra.publishes: true` and shows one publish card
// that it owns. The card shows the rows the pack declares for that step,
// `metadata.cinatra.publishRows: [{ label, input }]`, as label over value; a row
// with `kind: "artifacts"` shows the item itself.
// So this pack declares its publishing step and the card's rows, and keeps no
// confirmation of its own: no screen component, no root `hitlScreens`, no pause
// in the step's prompt. It no longer declares the former screen's id either
// (see "Retired screen id" above the field renderer case below).
//
// Two readers decide whether the declaration counts, and the cases below read
// the flow the way they do:
//   - the application's compiler (cinatra-ai/cinatra,
//     packages/agents/src/oas-compiler.ts, `collectPublishingSteps` and
//     `collectPublishRows`): `publishes` is the JSON boolean true on a
//     top-level node of kind ApiNode, AgentNode, FlowNode or ParallelFlowNode;
//     `publishRows` sits only beside it, as 1 to 4 rows, each an object with
//     exactly the keys `label` and `input`, the label one line of 1 to 60
//     characters with no space at either end, the input the title of one of
//     that node's own inputs, and no input shown twice;
//   - the pack check (cinatra-ai/ci, scripts/agent-publish-gate.mjs): every
//     step that can reach a connector declares `publishes` as a boolean, no id
//     takes the host's gate prefix, and the pack keeps no confirm step of its
//     own in front of a publishing step.
//
// The pack declares TWO publishing steps (cinatra-ai/cinatra#6394): the draft
// step (create_draft), behind the first card, creates the post as a draft, the
// state the application's former WordPress publishing created a post in; the
// publish step, behind the second card, makes that draft public. So making the
// post public is the person's own decision on its own card.
//
// These cases restate those rules over this pack's own flow; they do not run
// either reader. The kind gate in this repository's CI and the readers in
// their own repositories stay the checks of record.

import { existsSync, readFileSync } from "node:fs";

import { expect, test } from "vitest";

import { components, manifest, node, oas, titles } from "./__tests__/oas-contract.mjs";

const ACTION_KINDS = ["ApiNode", "AgentNode", "FlowNode", "ParallelFlowNode"];
const NO_CONNECTOR_KINDS = [
  "StartNode",
  "EndNode",
  "InputMessageNode",
  "OutputMessageNode",
  "BranchingNode",
];
const GATE_PREFIX = "cinatra_publish_gate__";

/** The node's own `metadata.cinatra`, or an empty object. */
const cinatraOf = (component) => component?.metadata?.cinatra ?? {};
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/** The top-level step ids, in the order of the flow's `nodes` list. */
const topLevelIds = () => (oas.nodes ?? []).map((entry) => entry.$component_ref);

/** The steps the compiler lists as publishing: `publishes` is exactly true. */
const publishingSteps = () =>
  topLevelIds().filter((id) => cinatraOf(components[id]).publishes === true);

/** Every object in the flow that carries a key under `metadata.cinatra`. */
function carriersOf(key) {
  const found = [];
  const stack = [["(root)", oas]];
  while (stack.length > 0) {
    const [name, value] = stack.pop();
    if (!value || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      for (const item of value) stack.push([name, item]);
      continue;
    }
    if (has(cinatraOf(value), key)) found.push(value.id ?? name);
    for (const [childKey, child] of Object.entries(value)) stack.push([childKey, child]);
  }
  return found;
}

test("the draft step and the publish step are the two steps the application holds, in that order, declared as the compiler reads it", () => {
  expect(publishingSteps(), "the steps that declare publishes: true").toEqual(["create_draft", "publish"]);
  for (const id of ["create_draft", "publish"]) {
    expect(
      ACTION_KINDS.includes(node(id).component_type),
      `${id} is a kind that can be the publishing action`,
    ).toBe(true);
    expect(topLevelIds(), `${id} is a top-level node of the flow`).toContain(id);
  }
  expect(
    has(cinatraOf(oas), "publishes"),
    "the flow root declares no publishes key",
  ).toBe(false);
  expect(carriersOf("publishes").sort(), "the nodes that declare publishes at all").toEqual(
    ["create_draft", "publish", "write_address", "write_post_html"],
  );
});

test("the address write-back writes but does not publish, and says so", () => {
  expect(cinatraOf(node("write_address")).publishes).toBe(false);
});

test("the HTML step publishes nothing, and says so", () => {
  expect(cinatraOf(node("write_post_html")).publishes).toBe(false);
});

test("every step that can reach a connector declares publishes as a boolean", () => {
  const checked = [];
  const undeclared = [];
  for (const [id, component] of Object.entries(components)) {
    if (!String(component?.component_type ?? "").endsWith("Node")) continue;
    if (NO_CONNECTOR_KINDS.includes(component.component_type)) continue;
    const cinatra = cinatraOf(component);
    if (cinatra.riskClass === "read_only") continue;
    checked.push(id);
    if (typeof cinatra.publishes !== "boolean") undeclared.push(id);
  }
  expect(checked, "the steps that the rule reads").toEqual(
    expect.arrayContaining(["create_draft", "publish", "write_address"]),
  );
  expect(undeclared, "steps the pack check would refuse as undeclared").toEqual([]);
});

test("no id in the flow takes the host's gate prefix", () => {
  const ids = [
    ...Object.keys(components),
    ...Object.values(components).map((c) => c?.id),
    ...topLevelIds(),
  ].filter((id) => typeof id === "string");
  expect(ids.filter((id) => id.startsWith(GATE_PREFIX))).toEqual([]);
});

test.each(["create_draft", "publish"])("the publishing step %s declares the rows its card shows, in the form the compiler accepts", (id) => {
  const publish = node(id);
  const rows = cinatraOf(publish).publishRows;
  expect(Array.isArray(rows), "publishRows is a list").toBe(true);
  expect(rows.length >= 1 && rows.length <= 4, "one to four rows").toBe(true);
  const inputs = titles(publish.inputs);
  const shown = [];
  for (const row of rows) {
    expect(Object.keys(row).sort(), "an items row has a kind, a label and an input, a text row a label and an input").toEqual(
      row.kind === "artifacts" ? ["input", "kind", "label"] : ["input", "label"],
    );
    expect(typeof row.label).toBe("string");
    expect(row.label.length >= 1 && row.label.length <= 60, "the label is 1 to 60 characters").toBe(
      true,
    );
    expect(row.label, "the label has no space at either end").toBe(row.label.trim());
    expect(/[\p{Cc}\u2028\u2029]/u.test(row.label), "the label is one line").toBe(false);
    expect(inputs, "the row shows one of the step's own inputs").toContain(row.input);
    expect(shown, "no input is shown twice").not.toContain(row.input);
    shown.push(row.input);
  }
  expect(carriersOf("publishRows"), "only the publishing steps carry rows").toEqual(["publish", "create_draft"]);
});

// The declared rows are the card's only rows. Both cards show the approved post
// itself, as an item (cinatra-ai/cinatra#7458), so no row repeats its title or
// its body (cinatra-ai/cinatra#7511).
test("both cards show the approved post as an item; the second also shows the draft it makes public, and neither repeats the title or the body of the post", () => {
  expect(cinatraOf(node("create_draft")).publishRows).toEqual([
    { kind: "artifacts", label: "Post", input: "approvedPost" },
  ]);
  expect(cinatraOf(node("publish")).publishRows).toEqual([
    { kind: "artifacts", label: "Post", input: "approvedPost" },
    { label: "Draft id on the site", input: "draftPostId" },
    { label: "Draft address", input: "draftAddress" },
    { label: "If you do not publish", input: "declineNote" },
  ]);
});

// The application copies every input of a publishing step into its approval
// record and ends the run when that record is over 64 KiB
// (cinatra-ai/cinatra, packages/agents/src/publish-decision-actions.ts,
// PUBLISH_SURFACED_VALUES_MAX_BYTES). The step takes what it sends and what its
// rows show, and no copy of the full text.
test("no publishing step has an input that carries the full text of the post (red: postText, or a data edge from the read of the words, into either step)", () => {
  expect(titles(node("create_draft").inputs).sort()).toEqual(["approvedPost", "instanceId", "postHtml", "postTitle", "truncated"].sort());
  expect(titles(node("publish").inputs).sort()).toEqual(
    ["approvedPost", "declineNote", "draftAddress", "draftPostId", "instanceId", "postArtifactId", "postRepresentationRevisionId", "postTitle"].sort(),
  );
  const fromTheWords = (id) =>
    oas.data_flow_connections
      .filter((e) => e.source_node.$component_ref === "read_post_text" && e.destination_node.$component_ref === id)
      .map((e) => `${e.source_output}>${e.destination_input}`)
      .sort();
  expect(fromTheWords("create_draft")).toEqual(["truncated>truncated"]);
  expect(fromTheWords("publish")).toEqual([
    "artifactId>postArtifactId",
    "representationRevisionId>postRepresentationRevisionId",
  ]);
  for (const id of ["create_draft", "publish"]) {
    const titleInto = oas.data_flow_connections.filter((e) => e.destination_node.$component_ref === id && e.destination_input === "postTitle");
    expect(titleInto.map((e) => `${e.source_node.$component_ref}.${e.source_output}`), "the title is the title step's answer").toEqual([
      "post_title.title",
    ]);
    expect(JSON.stringify(node(id).data)).not.toMatch(/postText/);
  }
});

// Retired screen id: `@cinatra-ai/blog-wordpress-publish-agent:draft-confirm`.
//
// This package no longer declares its former screen, and the declaration is not
// kept as a component-less entry. The application forbids product code from
// naming a publish package's screen kind (its test is
// `src/lib/__tests__/publish-pack-names-border.test.ts` in cinatra-ai/cinatra),
// and its manifest generator rejects a `cinatra.fieldRenderers` declaration
// whose kind the application does not know. So a package that declares
// `publishes: true` cannot keep a component-less declaration of its former
// screen.
//
// Recognising a stored step whose renderer id no binding declares any more is
// the application's job, not the package's. The application's change
// `resolveHitlGateRenderer` (packages/agents/src/orchestrator-mid-run-hitl.ts
// in cinatra-ai/cinatra, branch fix/unregistered-renderer-falls-to-floor) draws
// such a step with the application's own schema form and one Continue, on the
// run panel, the stepper and the standalone card. That change merges before the
// application pins this package version.
//
// Until then, a run parked at the former screen before this version shows "no
// renderer configured" in the application. That state already exists on the
// application's main for every retired id, and this package cannot change it.
test("the pack declares no UI package it has no screen for", () => {
  // No renderer ships, so nothing imports the host's UI kit.
  const declared = [
    ...Object.keys(manifest.peerDependencies ?? {}),
    ...Object.keys(manifest.peerDependenciesMeta ?? {}),
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
  ];
  expect(declared).not.toContain("@cinatra-ai/sdk-ui");
});

test("the pack keeps no confirmation of its own in front of the publishing step", () => {
  const rootCinatra = cinatraOf(oas);
  expect(has(rootCinatra, "hitlScreens"), "the flow root lists no screen").toBe(false);
  expect(cinatraOf(node("publish")).requiresApproval).toBe(false);
  const intoPublish = (oas.control_flow_connections ?? [])
    .filter((edge) => edge.to_node?.$component_ref === "publish")
    .map((edge) => components[edge.from_node?.$component_ref]?.component_type);
  expect(intoPublish.length, "a control edge leads into the publishing step").toBeGreaterThan(0);
  expect(intoPublish, "the steps with a control edge into the publishing step").not.toContain(
    "InputMessageNode",
  );
  // The one step that waits for a person is the review of the post
  // (review-before-publish.test.mjs). The pack check walks back from the
  // publishing step and refuses a pause it reaches; the read of the pinned words stands
  // between the review and the publishing step.
  expect(
    Object.entries(components)
      .filter(([, c]) => c?.component_type === "InputMessageNode")
      .map(([id]) => id),
    "the steps of the flow that wait for a person",
  ).toEqual(["review_post"]);
  expect(has(manifest.cinatra, "fieldRenderers"), "no field renderer is declared").toBe(false);
  expect(existsSync(new URL("../src/renderers", import.meta.url)), "no screen source ships").toBe(false);
  expect(JSON.stringify(oas), "no step of the flow names a renderer").not.toMatch(/x-renderer/);
  const RETIRED_SCREEN_ID = "@cinatra-ai/blog-wordpress-publish-agent:draft-confirm";
  for (const file of ["../package.json", "../cinatra/oas.json"]) {
    expect(
      readFileSync(new URL(file, import.meta.url), "utf8"),
      `the retired screen id is not declared in ${file}`,
    ).not.toContain(RETIRED_SCREEN_ID);
  }
});

test("neither step's prompt pauses for a confirmation of its own", () => {
  for (const id of ["create_draft", "publish"]) {
    const system = node(id).data.system;
    expect(system).not.toMatch(/INTERRUPT/);
    expect(system).not.toMatch(/HITL/);
  }
  expect(node("create_draft").data.system, "the draft prompt says the person has already decided").toMatch(
    /That decision is the decision to create the draft\./,
  );
  expect(node("publish").data.system, "the publish prompt says the person has already decided").toMatch(
    /the person has already approved making this draft public/,
  );
});

// Every branch of the step runs after the application's card approved the
// publish, so each envelope the step returns keeps `approved: true`. A branch
// that fails reports it in `publishedUrl`, `addressWritten` and `summary`,
// never by turning the approval into a decline.

/** The prompt's section (one `### ` heading to the next) that `pattern` matches. */
const sectionOf = (pattern) =>
  node("publish")
    .data.system.split(/\n(?=### )/)
    .find((section) => pattern.test(section));

/** Every `approved` value a section sets, in order. */
const approvedIn = (section) =>
  [...String(section ?? "").matchAll(/approved"?: (true|false)/g)].map((m) => m[1]);

/** The draft step's prompt section (one `### ` heading to the next) that `pattern` matches. */
const draftSectionOf = (pattern) =>
  node("create_draft")
    .data.system.split(/\n(?=### )/)
    .find((section) => pattern.test(section));

test("the cut-short-read branch is the draft step's, and it creates nothing", () => {
  const section = draftSectionOf(/When `truncated` is true/);
  expect(section, "the draft prompt has a cut-short-read branch").toBeDefined();
  expect(section).toMatch(/Create nothing/);
  expect(section).toMatch(/the failure envelope of Step 3/);
  expect(sectionOf(/When `truncated` is true/), "the publish step takes no read state").toBeUndefined();
});

test("the no-title branch is the draft step's, and it creates nothing", () => {
  const section = draftSectionOf(/When `postTitle` is empty/);
  expect(section, "the draft prompt has a no-title branch").toBeDefined();
  expect(section).toMatch(/Create nothing/);
  expect(section).toMatch(/the failure envelope of Step 3/);
});

test("the no-draft branch of the publish step keeps the approval the card gave and changes nothing", () => {
  const section = sectionOf(/When `draftPostId` is empty/);
  expect(section, "the prompt has a no-draft branch").toBeDefined();
  expect(
    approvedIn(section),
    "the no-draft branch returns approved: true after the card approved",
  ).toEqual(["true"]);
  expect(section).toMatch(/Change nothing/);
  expect(section).toMatch(/the failure envelope of Step 4/);
});

test("the no-ability branch keeps the approval the card gave", () => {
  const section = sectionOf(/If the listing offers no such ability/);
  expect(section, "the prompt has a no-ability branch").toBeDefined();
  expect(
    approvedIn(section),
    "the no-ability branch returns approved: true after the card approved",
  ).toEqual(["true"]);
});

test("the failed-site-call branch keeps the approval the card gave", () => {
  const section = sectionOf(/If the call throws/);
  expect(section, "the prompt has a failed-site-call branch").toBeDefined();
  expect(
    approvedIn(section),
    "the failed-site-call branch returns approved: true after the card approved",
  ).toEqual(["true"]);
});

test("the published branch keeps the approval the card gave", () => {
  const section = sectionOf(/^### Step \d+ — return$/m);
  expect(section, "the prompt has a return step").toBeDefined();
  expect(
    approvedIn(section),
    "every envelope of the return step carries approved: true after the card approved",
  ).toEqual(["true", "true", "true"]);
});

// ---------------------------------------------------------------------------
// Every envelope the step documents is a valid answer under its declared outputs.
// The runtime asks the model for a strict structured output: every declared
// output and every declared member of addressPatch must appear, and no other
// key may (docker/wayflow/agent_loader.py in cinatra, _strict_declared_subschema).
// The checks below read the envelopes from the JSON blocks of the return step
// and validate them against that contract, structurally.
// ---------------------------------------------------------------------------

const PRIMITIVE = { string: "string", boolean: "boolean", integer: "number", number: "number" };

/** Every reason `value` is not a valid answer for the declared subschema at `path`. */
const strictViolations = (schema, value, path) => {
  const type = schema.json_schema?.type ?? schema.type;
  if (type === "object") {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return [`${path} is not an object`];
    }
    const members = schema.json_schema?.properties ?? schema.properties ?? {};
    const problems = [];
    for (const name of Object.keys(members)) {
      if (!has(value, name)) problems.push(`${path}.${name} is missing`);
      else problems.push(...strictViolations(members[name], value[name], `${path}.${name}`));
    }
    for (const name of Object.keys(value)) {
      if (!has(members, name)) problems.push(`${path}.${name} is not declared`);
    }
    return problems;
  }
  return typeof value === PRIMITIVE[type] ? [] : [`${path} is not a ${type}`];
};

/** The answer as the declared outputs of the step read it. */
const answerViolations = (answer) =>
  strictViolations(
    { type: "object", properties: Object.fromEntries(node("publish").outputs.map((o) => [o.title, o])) },
    answer,
    "answer",
  );

/** The JSON blocks of the return step, parsed. */
const returnEnvelopes = () =>
  [...sectionOf(/^### Step \d+ — return$/m).matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) =>
    JSON.parse(m[1]),
  );

/** The documented envelopes by name, in the order the return step lists them. */
const envelope = (name) => {
  const [published, partial, failure] = returnEnvelopes();
  return { published, partial, failure }[name];
};

/** The members of the declared address patch. */
const patchMembers = () => {
  const members = Object.keys(node("publish").outputs.find((o) => o.title === "addressPatch").json_schema.properties);
  // Every comparison with this list would hold trivially if the schema named no member.
  expect(members.length, "the address patch declares members").toBeGreaterThan(0);
  return members;
};

test("the return step documents a published, a partial and a failure envelope", () => {
  const envelopes = returnEnvelopes();
  expect(envelopes.map((e) => e.addressWritten)).toEqual([true, false, false]);
});

test("every documented envelope is a valid answer under the declared outputs", () => {
  const envelopes = returnEnvelopes();
  expect(envelopes).toHaveLength(3);
  for (const envelope of envelopes) {
    expect(answerViolations(envelope)).toEqual([]);
  }
});

test("the failure envelope publishes nothing and gives the write step nothing to write", () => {
  const failure = envelope("failure");
  expect(failure.approved).toBe(true);
  expect(failure.publishedUrl).toBe("");
  expect(failure.publishedExternalId).toBe("");
  expect(Object.keys(failure.addressPatch)).toEqual(patchMembers());
  expect(Object.values(failure.addressPatch).every((v) => v === "")).toBe(true);
});

test("the return step chooses the envelope by one rule, and only it sets addressWritten", () => {
  const text = sectionOf(/^### Step \d+ — return$/m);
  expect(text).toMatch(/Choose the envelope by one rule, from what the site returned:/);
  expect(text).toMatch(/- Complete: all three members of the patch are non-empty strings[^\n]*Return the published envelope\./);
  expect(text).toMatch(/- Partial: the site made the post publicly published and returned its address or its own id, but not both\. Return the partial envelope\./);
  expect(text).toMatch(/- Nothing: [^\n]*Return the failure envelope\./);
  const outside = node("publish").data.system.replace(text, "");
  expect(
    outside,
    "no other step sets addressWritten or describes when the patch is filled",
  ).not.toMatch(/Set `addressWritten`|addressWritten`? (to|is) (true|false)|is the empty patch/);
  expect(outside, "no other step chooses an envelope by the site's report alone").not.toMatch(
    /publicly published, return/,
  );
});

// The leaf's write condition, as the leaf states it: each named member is
// present and non-empty.
const leafRenders = (patch) => {
  const leaf = node("write_address").data.input.data;
  const cond = leaf.match(/\{% if ([^%]*) %\}/)[1];
  const names = [...cond.matchAll(/\('([^']+)' in addressPatch and addressPatch\['\1'\]\)/g)].map(
    (m) => m[1],
  );
  expect(names).toEqual(patchMembers());
  return names.every((n) => has(patch, n) && patch[n] !== "") ? JSON.stringify(patch) : "{}";
};

// A partial result: the site published the page and returned one receipt value
// but not the other. The answer keeps that value at the top level, so the run
// can tell an existing page from no publish, and the patch stays empty, so
// nothing is written.
const partialAnswers = () => {
  const base = {
    ...envelope("partial"),
    postArtifactId: "art-1",
    postRepresentationRevisionId: "rev-1",
  };
  return [
    {
      ...base,
      publishedUrl: "https://example.com/a-post/",
      publishedExternalId: "",
      summary: "Published at https://example.com/a-post/ but the site returned no id.",
    },
    {
      ...base,
      publishedUrl: "",
      publishedExternalId: "42",
      summary: "Published as page 42 but the site returned no address.",
    },
  ];
};

test("the partial envelope keeps the returned receipt at the top level and an empty patch", () => {
  const partial = envelope("partial");
  expect(partial.approved).toBe(true);
  expect(partial.addressWritten).toBe(false);
  expect(Object.keys(partial.addressPatch)).toEqual(patchMembers());
  expect(Object.values(partial.addressPatch).every((v) => v === "")).toBe(true);
  expect(partial.publishedUrl, "the top-level address is what the site returned").toMatch(/\S/);
  expect(partial.publishedExternalId, "the top-level id is what the site returned").toMatch(/\S/);
  for (const answer of partialAnswers()) {
    expect(answerViolations(answer)).toEqual([]);
    expect(answer.addressWritten).toBe(false);
    expect(Object.values(answer.addressPatch).every((v) => v === "")).toBe(true);
  }
});

test("a partial result is distinguishable from no publish by its top-level receipt", () => {
  const noPublish = (a) => a.publishedUrl === "" && a.publishedExternalId === "";
  expect(noPublish(envelope("failure")), "the failure envelope has no receipt").toBe(true);
  for (const answer of partialAnswers()) {
    expect(noPublish(answer), "a partial answer carries the receipt the site returned").toBe(false);
  }
});

test("the write leaf renders {} for a partial result", () => {
  for (const answer of partialAnswers()) {
    expect(leafRenders(answer.addressPatch)).toBe("{}");
  }
  // Even a half-filled patch the model should not build writes nothing.
  expect(
    leafRenders({
      wordpressPublishedUrl: "https://example.com/a-post/",
      wordpressPublishedExternalId: "",
      wordpressPublishedRevisionId: "rev-1",
    }),
  ).toBe("{}");
});

test("the published envelope fills every member of the patch", () => {
  const published = envelope("published");
  expect(Object.keys(published.addressPatch)).toEqual(patchMembers());
  expect(Object.values(published.addressPatch).every((v) => v !== "")).toBe(true);
});

test("the strict check refuses the empty object as an address patch", () => {
  const failure = envelope("failure");
  expect(answerViolations({ ...failure, addressPatch: {} })).toEqual(
    patchMembers().map((name) => `answer.addressPatch.${name} is missing`),
  );
});

test("the write step writes the patch only when every declared member is non-empty", () => {
  const leaf = node("write_address").data.input.data;
  const gate = leaf.match(/\{% if ([^%]*) %\}\{"[^%]*\}\{% else %\}\{\}\{% endif %\}$/);
  expect(gate, "the leaf renders the patch under one condition, else {}").not.toBeNull();
  expect(gate[1], "the condition asks each declared member to be present and non-empty").toBe(
    patchMembers()
      .map((name) => `('${name}' in addressPatch and addressPatch['${name}'])`)
      .join(" and "),
  );
});

test("the draft step's documented envelopes carry exactly its declared outputs, and the failure envelope names no post", () => {
  const draft = node("create_draft");
  const declared = draft.outputs.map((o) => o.title).sort();
  expect(declared).toEqual(["draftAddress", "draftPostId", "draftStatus", "summary"]);
  const recipe = draft.data.system;
  const createdAt = recipe.indexOf("The created envelope");
  const failedAt = recipe.indexOf("The failure envelope, when no post was created");
  expect(createdAt, "the recipe heads the created envelope").toBeGreaterThanOrEqual(0);
  expect(failedAt, "the failure envelope is headed after the created one").toBeGreaterThan(createdAt);
  // Each block is searched only in its own part of the recipe, so that one example
  // can never stand in for the other.
  const documented = (part, name) => {
    const block = /```json\n([\s\S]*?)\n```/.exec(part);
    expect(block, `the recipe spells out ${name}`).not.toBeNull();
    return JSON.parse(block[1]);
  };
  const created = documented(recipe.slice(createdAt, failedAt), "the created envelope");
  expect(Object.keys(created).sort()).toEqual(declared);
  // A created post is reported with what the site returned: no value is blank.
  for (const name of declared) expect(created[name], `the created envelope fills ${name}`).toMatch(/\S/);
  const failed = documented(recipe.slice(failedAt).split(/\n(?=### )/)[0], "the failure envelope");
  expect(Object.keys(failed).sort()).toEqual(declared);
  // A failed creation reports no status, no id and no address, so the check behind
  // the step can never take it for a draft.
  expect([failed.draftStatus, failed.draftPostId, failed.draftAddress]).toEqual(["", "", ""]);
});
