// THE RUN PUBLISHES THE REVISION THE REVIEW APPROVED (cinatra-ai/cinatra#3471,
// #3650, #5107).
//
// The run parks on the host's review of the post. The person can approve the
// revision the run started with, or choose Regenerate and approve the successor
// revision. The host resumes the review step with its answer, JSON text that
// names the approved target (cinatra-ai/cinatra,
// src/lib/artifacts/artifact-review-rejection.ts, buildReviewApproveEnvelope).
// The read of the words, the publish card's "Post HTML" row and the publishing
// step must take that target, never the revision the run started with.
//
// THE READS. The step in front of the review (gather_review_target) reads the
// post's record through artifacts_get on purpose: it builds the target set the
// person reviews. The step right behind the review (read_post_record) reads the
// record again, read-only, for the title: it runs whatever the answer was. The
// flow's own check behind it (review_answer_wrap, review_answer_check,
// review_answer_branch: a template, a jq extract and a branch, no package code)
// reads the answer FIRST; an answer that is not an approval of exactly the
// expected artifact and one revision FAILS the run there with one sentence: the
// branch goes to a step that calls the host's run_refuse with that sentence
// (cinatra#5107), which the host answers as a tool module's refusal (403 with
// the sentence), so the step raises and the run fails; the closing message
// behind it, with the same sentence, runs only if that call ever answers
// success. So
// behind a refused review exactly that one record read has happened: no
// content read, no card, no write-back call and no site call. After an approval
// the host's own content read (read_post_text) reads that revision, and the
// title is read after the review, so a title changed while the review was open
// is the one that is published.
//
// The cases run the flow as the runtime wires it: they follow cinatra/oas.json's
// control and data edges from the start, fill each `{{ name }}` slot of a
// step's call data from its inputs, give the review step the answer, render the
// template steps, run the extract steps' jq programs with the jq command line
// tool (it must be on the PATH; the runtime runs the same programs through jq
// for Python, on the step's parsed text), follow the branch the mapping names,
// answer the host reads from fakes, and stop in front of the publishing step,
// where the application shows its card, or at the run_refuse step of a refused
// review, which fails the run (or, when a case makes that call answer success,
// at the closing message behind it). The model steps are not run: what each is given is what its card shows
// and what it sends. The post is created as a draft behind the FIRST card (create_draft, the card's Title and
// Post HTML rows); the trace answers that step with a stand-in draft and goes on to the SECOND card, in front of
// the publishing step that makes the draft public (cinatra-ai/cinatra#6394).

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

import { expect, test } from "vitest";

import { manifest, node, oas } from "./__tests__/oas-contract.mjs";

const START = "start";
const GATHER = "gather_review_target";
const REVIEW = "review_post";
const RECORD = "read_post_record";
const WRAP = "review_answer_wrap";
const CHECK = "review_answer_check";
const BRANCH = "review_answer_branch";
const READ = "read_post_text";
const TITLE_WRAP = "post_title_wrap";
const TITLE = "post_title";
const TITLE_BRANCH = "title_branch";
const FALLBACK = "fallback_title";
const RESOLVED = "resolved_title";
const HTML_STEP = "write_post_html";
const CREATE = "create_draft";
const DRAFT_WRAP = "draft_check_wrap";
const DRAFT_CHECK = "draft_check";
const DRAFT_BRANCH = "draft_branch";
const PUBLISH = "publish";
const WRITE = "write_address";

const ARTIFACT = "art-post-1";
const ORIGINAL = "rev-original";
const SUCCESSOR = "rev-successor";
const WORDS = {
  [ORIGINAL]: "# The original post\n\nThe words the run started with.",
  [SUCCESSOR]: "# The regenerated post\n\nThe words a person approved after Regenerate.",
};

const refOf = (r) => r?.$component_ref;

/** The host tool that fails the run with one sentence (cinatra#5107). */
const REFUSE_TOOL = "run_refuse";
/** The step in front of a closing message that fails the run with its sentence. */
const REFUSAL_OF = (ending) => `refuse_${ending}`;

/**
 * What the host answers a run_refuse call with a sentence within the module
 * road's bounds: the refusal a tool module gives for that sentence, 403 with
 * "extension_tool: `run_refuse` refused the call: <sentence>" (cinatra-ai/cinatra,
 * src/lib/extension-tool-dispatch.ts). The step raises on it and the run fails.
 */
class RunRefused extends Error {
  constructor(sentence) {
    super(`extension_tool: \`${REFUSE_TOOL}\` refused the call: ${sentence}`);
    this.status = 403;
    this.sentence = sentence;
  }
}

/**
 * A stand-in for the HTML step's model answer: a value built from the words the
 * step is given, so a case can tell that the card's HTML row and the publishing
 * step's body are the answer of that step, for those words. The conversion
 * itself is the skill's (blog-post-html); this suite does not run a model.
 */
const HTML_OF = (words) => `<p data-stand-in>${words}</p>`;

/** A stand-in for the draft step's model answer: the site created the post as a draft. */
const DRAFT_CREATED = { draftStatus: "draft", draftPostId: "501", draftAddress: "https://site.example/?p=501", summary: "Created draft 501." };

/** The line the second card shows about a decline, for post `id`. */
const DECLINE_NOTE = (id) =>
  `If you choose Do not publish, post ${id} stays on the site as a draft, and the run ends. Running this agent again creates a second draft: publish or delete this one in WordPress instead.`;

/** The review's answer for an approval of `targets`, as the host builds it. */
const approval = (targets, comment = null) =>
  JSON.stringify({
    approved: true,
    review: { envelopeVersion: 1, decision: "approved", reviewTaskId: "wayflow-task-1", comment, targets },
  });

/** A legacy rejection: no `approved` key, decision "rejected". */
const rejection = (targets) =>
  JSON.stringify({
    review: { envelopeVersion: 1, decision: "rejected", reviewTaskId: "wayflow-task-1", comment: null, targets },
  });

/** Fills every `{{ name }}` and `{{ name | tojson }}` slot of the strings in `value` from `inputs`. */
function fill(value, inputs) {
  if (typeof value === "string") {
    return value
      .replace(/\{#[\s\S]*?#\}/g, "")
      .replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*(\|\s*tojson\s*)?\}\}/g, (_, name, tojson) => {
        if (!Object.hasOwn(inputs, name)) throw new Error(`the slot ${name} has no input`);
        return tojson ? JSON.stringify(inputs[name]) : String(inputs[name]);
      });
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, inputs));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, inputs)]));
  }
  return value;
}

/** The slot form the template steps use: a value as JSON, every backtick escaped. */
const TEMPLATE_SLOT = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\|\s*tojson\s*\|\s*replace\('`',\s*'\\\\u0060'\)\s*\}\}/g;

/** Render plain slots for passthroughs and escaped JSON slots for extracts. */
function renderTemplate(step, inputs) {
  if (/^(?:\{\{\s*\w+\s*\}\})+$/.test(step.template)) return fill(step.template, inputs);
  const out = step.template.replace(/\{#[\s\S]*?#\}/g, "").replace(TEMPLATE_SLOT, (_, name) => {
    if (!Object.hasOwn(inputs, name)) throw new Error(`${step.id}: the slot ${name} has no input`);
    return JSON.stringify(inputs[name] ?? null).replace(/`/g, "\\u0060");
  });
  if (/\{\{|\{%|\{#/.test(out)) throw new Error(`${step.id}: a template form this trace does not render`);
  return out;
}

/**
 * Runs an extract step as the runtime's ExtractValueFromJsonStep does for a
 * text it reads whole: one strict JSON text without a code fence (the template
 * step in front writes exactly that), then one jq program per output; a
 * program that answers null leaves the output at its default.
 */
function extract(step, text) {
  expect(text.includes("```"), `${step.id} is given no code fence`).toBe(false);
  JSON.parse(text);
  const outputs = {};
  for (const output of step.outputs) {
    const program = step.output_values[output.title];
    const answer = JSON.parse(execFileSync("jq", ["-c", program], { input: text, encoding: "utf8" }));
    outputs[output.title] = answer === null ? output.default : answer;
  }
  return outputs;
}

/**
 * Runs the flow from the start to the step in front of the publishing step, or
 * to the end of a run that publishes nothing.
 * Returns
 *   - `steps`: every step the run reached, in order (the publishing step
 *     included when the run reaches its card);
 *   - `reads`: EVERY read the run made, in order, each with the step that made
 *     it: each `artifacts_get` (with or without the echo of its input) and
 *     each content read. Nothing is passed through unrecorded;
 *   - `calls`: every host tool every step called, in order, with its step;
 *   - the inputs the publishing step is given (what the card shows and what
 *     goes out), or the sentence a refused run ended with (`refusal`) and the
 *     step it ended at (`stoppedAt`): the run_refuse step, whose call fails the
 *     run (`failure` is then the host's refusal, a RunRefused), or, when
 *     `refuseCall` is "answers" (the call answers success), the closing
 *     message behind it;
 *   - `recordOutcomes`: for each record read, in order, the step that made it
 *     and whether the read answered (`ok: true`) or failed (`ok: false`);
 *   - `readsAfterReview` and `callsAfterReview`: the part of `reads` and of
 *     `calls` made behind the review's pause;
 *   - `failure`: the error a failed host read threw, with the run stopped at
 *     that step (`stoppedAt`); null otherwise;
 *   - `htmlInput`: the words the HTML step was given (null when it did not run);
 *   - `draftInputs` and `draftCard`: what the draft step was given and what its
 *     card (the FIRST card) shows; null when the run did not reach it. The
 *     draft step answers `draftAnswer` (by default a created draft), and the
 *     run goes on to the SECOND card, whose inputs and rows are
 *     `publishInputs` and `card`.
 * `record` answers the record read: by default the record of the artifact it
 * was asked for, with `recordTitle`; a function is called with the artifact id
 * the step that makes the read (GATHER before the review, RECORD behind it)
 * and whether the review has been passed, and may throw, as a failed read does.
 * `contentRead` may replace the host's content read (it may throw),
 * `postArtifactId` the artifact the run is started with, and `refuseCall` how
 * the host answers a run_refuse call: "refuses" (403, the host's answer) or
 * "answers" (a success, to reach the closing message behind it).
 */
async function runToThePublishCard({
  reviewDecision,
  recordTitle = "The post's own title",
  words = WORDS,
  record,
  contentRead,
  postArtifactId = ARTIFACT,
  refuseCall = "refuses",
  fallbackAnswer = "",
  draftAnswer = DRAFT_CREATED,
}) {
  const reads = [];
  const calls = [];
  const steps = [];
  const recordOutcomes = [];
  let cut = null;
  let htmlInput = null;
  let draftInputs = null;
  let draftCard = null;
  const afterReview = () => ({
    readsAfterReview: cut === null ? [] : reads.slice(cut.reads),
    callsAfterReview: cut === null ? [] : calls.slice(cut.calls),
  });
  const answerRecord =
    record ?? ((artifactId) => ({ artifactId, title: recordTitle, objectType: "@cinatra-ai/blog-post-artifact:post" }));
  // The host's content read (cinatra-ai/cinatra, src/lib/artifacts/extension-artifact-reads.ts):
  // it answers the revision it was asked for, its words and whether they were cut short.
  const hostContentRead = async ({ artifactId, representationRevisionId, objectType }) => {
    if (artifactId !== ARTIFACT || !Object.hasOwn(words, representationRevisionId)) {
      throw new Error("the revision does not resolve");
    }
    expect(objectType, "the read names the post type").toBe("@cinatra-ai/blog-post-artifact:post");
    return {
      artifactId,
      representationRevisionId,
      mime: "text/markdown",
      text: words[representationRevisionId],
      truncated: false,
      objectType,
    };
  };

  const outputs = {
    [START]: { postArtifactId, postRepresentationRevisionId: ORIGINAL, instanceId: "site-1", cinatra_run_id: "run-1" },
  };
  const inputsOf = (id) => {
    const into = {};
    for (const input of node(id).inputs ?? []) if (Object.hasOwn(input, "default")) into[input.title] = input.default;
    for (const e of oas.data_flow_connections) {
      if (refOf(e.destination_node) !== id) continue;
      const from = outputs[refOf(e.source_node)];
      if (from && Object.hasOwn(from, e.source_output)) into[e.destination_input] = from[e.source_output];
    }
    return into;
  };
  const done = (rest) => ({
    steps,
    reads,
    calls,
    recordOutcomes,
    ...afterReview(),
    publishInputs: null,
    card: null,
    refusal: null,
    failure: null,
    stoppedAt: null,
    htmlInput,
    ownTitle: outputs[TITLE]?.title,
    draftInputs,
    draftCard,
    ...rest,
  });

  let id = refOf(oas.start_node);
  let branch = null;
  const visited = new Set();
  while (true) {
    const next = oas.control_flow_connections
      .filter((e) => refOf(e.from_node) === id && (branch === null ? !e.from_branch : e.from_branch === branch))
      .map((e) => refOf(e.to_node));
    expect(next.length, `one way out of ${id}${branch === null ? "" : ` on ${branch}`}`).toBe(1);
    id = next[0];
    branch = null;
    if (visited.has(id)) throw new Error(`the run loops at ${id}`);
    visited.add(id);
    const step = node(id);
    if (step.component_type === "EndNode") return done({});
    steps.push(id);
    const inputs = inputsOf(id);
    if (id === CREATE) {
      // The first card: the application asks in front of the draft step. The
      // model step is not run; its answer is the stand-in draft.
      draftInputs = inputs;
      draftCard = Object.fromEntries((step.metadata.cinatra.publishRows ?? []).map((r) => [r.label, inputs[r.input]]));
      outputs[id] = draftAnswer;
      continue;
    }
    if (id === PUBLISH) {
      const card = Object.fromEntries((step.metadata.cinatra.publishRows ?? []).map((r) => [r.label, inputs[r.input]]));
      return done({ publishInputs: inputs, card });
    }
    if (step.component_type === "InputMessageNode") {
      outputs[id] = { [step.outputs[0].title]: reviewDecision };
      cut = { reads: reads.length, calls: calls.length };
      continue;
    }
    if (step.component_type === "PluginTemplateNode") {
      outputs[id] = { output: renderTemplate(step, inputs) };
      continue;
    }
    if (step.component_type === "PluginExtractNode") {
      outputs[id] = extract(step, inputs.text);
      continue;
    }
    if (step.component_type === "BranchingNode") {
      const value = String(Object.values(inputs)[0]);
      branch = Object.hasOwn(step.mapping, value) ? step.mapping[value] : "default";
      continue;
    }
    if (step.component_type === "OutputMessageNode") {
      // A closing message: the run goes on to the end, which writes nothing.
      const rest = oas.control_flow_connections.filter((e) => refOf(e.from_node) === id).map((e) => refOf(e.to_node));
      expect(rest.map((to) => node(to).component_type), `${id} leads only to the end`).toEqual(["EndNode"]);
      return done({ refusal: step.message, stoppedAt: id });
    }
    if (id === FALLBACK) {
      expect(step.url).toBe("{{CINATRA_BASE_URL}}/api/llm-bridge");
      expect(inputs).toEqual({ instanceId: "site-1" });
      expect(fill(step.data.user, inputs)).toContain("- instanceId: site-1");
      expect(step.outputs).toEqual([{ title: "postTitle", type: "string" }]);
      outputs[id] = { postTitle: fallbackAnswer };
      continue;
    }
    if (id === HTML_STEP) {
      // The HTML step is a model step that calls no host tool; its answer is
      // the stand-in above, built from the words it is given.
      expect(Object.keys(inputs), "the HTML step is given the approved words only").toEqual(["postText"]);
      htmlInput = inputs.postText;
      outputs[id] = { postHtml: HTML_OF(inputs.postText) };
      continue;
    }
    const data = fill(step.data, inputs);
    calls.push({ step: id, tool: data.tool });
    if (data.tool === "artifacts_get") {
      // The record read is a read whether or not the host echoes the call's
      // input back (result_input_passthrough): both are recorded.
      reads.push({ step: id, read: "artifacts_get", artifactId: data.input.artifactId });
      let answer;
      try {
        answer = answerRecord(data.input.artifactId, id, cut !== null);
        recordOutcomes.push({ step: id, ok: true });
      } catch (e) {
        recordOutcomes.push({ step: id, ok: false });
        return done({ failure: e, stoppedAt: id });
      }
      outputs[id] = data.result_input_passthrough === true ? { ...data.input } : { artifact: answer };
    } else if (data.tool === "artifact_content_read") {
      const { artifactId, representationRevisionId } = data.input;
      reads.push({ step: id, read: "content", artifactId, representationRevisionId });
      try {
        outputs[id] = await (contentRead ?? hostContentRead)(data.input);
      } catch (e) {
        return done({ failure: e, stoppedAt: id });
      }
    } else if (data.tool === REFUSE_TOOL) {
      const { sentence } = data.input;
      if (refuseCall === "answers") {
        outputs[id] = {};
        continue;
      }
      return done({ failure: new RunRefused(sentence), refusal: sentence, stoppedAt: id });
    } else {
      throw new Error(`the run reached ${id} (${data.tool}) before the publishing step`);
    }
  }
}

/** The one read in front of the review: the record read that builds the target set. */
const PRE_REVIEW_READ = { step: GATHER, read: "artifacts_get", artifactId: ARTIFACT };

/** The record read right behind the review: read-only, it runs whatever the answer was. */
const RECORD_READ = { step: RECORD, read: "artifacts_get", artifactId: ARTIFACT };

/** The full read log of a run whose review approved `revision`, in order. */
const APPROVED_READS = (revision) => [
  PRE_REVIEW_READ,
  RECORD_READ,
  { step: READ, read: "content", artifactId: ARTIFACT, representationRevisionId: revision },
];

/** Every step whose call writes the store, and every step that names a site tool. */
const ALL_STEPS = Object.keys(oas.$referenced_components ?? {}).filter((id) => node(id)?.component_type);
const SITE_TOOLS = (manifest.cinatra?.consumes ?? [])
  .map((c) => c.primitive)
  .filter((name) => typeof name === "string" && name.startsWith("wordpress_"));
const STEPS_THAT_WRITE_THE_STORE = ALL_STEPS.filter((id) => node(id).data?.tool === "objects_update");
const STEPS_THAT_REACH_THE_SITE = ALL_STEPS.filter((id) =>
  SITE_TOOLS.some((tool) => JSON.stringify(node(id)).includes(tool)),
);

/** The artifact the write step after the publishing step writes the address onto. */
function writeTargetSource() {
  return oas.data_flow_connections
    .filter((e) => refOf(e.destination_node) === WRITE && e.destination_input === "postArtifactId")
    .map((e) => `${refOf(e.source_node)}.${e.source_output}`);
}

test("after Regenerate and an approval of the successor, the read, the card's Post HTML row and the publish are the successor's (red: any of them from the revision the run started with)", async () => {
  const run = await runToThePublishCard({
    reviewDecision: approval([{ artifactId: ARTIFACT, representationRevisionId: SUCCESSOR }]),
  });
  expect(run.refusal).toBeNull();
  expect(run.steps).toEqual([GATHER, REVIEW, RECORD, WRAP, CHECK, BRANCH, READ, TITLE_WRAP, TITLE, TITLE_BRANCH, RESOLVED, HTML_STEP, CREATE, DRAFT_WRAP, DRAFT_CHECK, DRAFT_BRANCH, PUBLISH]);
  expect(run.reads, "the record before the review, then behind it the record and, after the check, the words, each once").toEqual(
    APPROVED_READS(SUCCESSOR),
  );
  expect(Object.hasOwn(run.draftCard, "Post text"), "the card shows no copy of the words").toBe(false);
  expect(Object.hasOwn(run.draftInputs, "postText"), "the draft step is given no copy of the words").toBe(false);
  expect(Object.hasOwn(run.publishInputs, "postText"), "the publishing step is given no copy of the words").toBe(false);
  expect(run.draftCard["Post HTML"], "the card's HTML row is the HTML of the successor's words").toBe(HTML_OF(WORDS[SUCCESSOR]));
  expect(run.draftInputs.postHtml, "the body that goes out is the value the card shows").toBe(run.draftCard["Post HTML"]);
  expect(run.publishInputs.postArtifactId).toBe(ARTIFACT);
  expect(run.publishInputs.postRepresentationRevisionId, "the address patch names the revision that went out").toBe(
    SUCCESSOR,
  );
  expect(run.draftInputs.truncated).toBe(false);
});

test("an approval of the revision the run started with publishes that revision, taken from the review's answer (red: the read fed from the start inputs)", async () => {
  const run = await runToThePublishCard({
    reviewDecision: approval([{ artifactId: ARTIFACT, representationRevisionId: ORIGINAL }], "Looks good."),
  });
  expect(run.refusal).toBeNull();
  expect(run.reads).toEqual(APPROVED_READS(ORIGINAL));
  expect(run.draftCard["Post HTML"]).toBe(HTML_OF(WORDS[ORIGINAL]));
  expect(run.draftInputs.postHtml).toBe(HTML_OF(WORDS[ORIGINAL]));
  expect(run.publishInputs.postRepresentationRevisionId).toBe(ORIGINAL);

  const into = (id) =>
    oas.data_flow_connections
      .filter((e) => refOf(e.destination_node) === id)
      .map((e) => `${refOf(e.source_node)}.${e.source_output}`);
  expect(into(WRAP), "the check takes the review's answer").toContain(`${REVIEW}.${node(REVIEW).outputs[0].title}`);
  expect(into(READ), "the read takes the revision the check took from the answer").toEqual([
    `${CHECK}.artifactId`,
    `${CHECK}.representationRevisionId`,
    `${START}.cinatra_run_id`,
  ]);
  for (const id of [WRAP, CHECK, BRANCH, READ]) {
    expect(into(id), `and never the revision the run started with (${id})`).not.toContain(`${START}.postRepresentationRevisionId`);
  }
});

// THE PAGE'S TITLE. The pinned draft writer files the title as the artifact's
// own title and starts the body at its first `## ` section, with no `# ` title
// heading (cinatra-ai/blog-draft-writer-agent, cinatra/oas.json). The card's
// Title row and the publishing step's title are the record's own title; only
// when the record has none is a leading `# ` heading used, and a `## ` section
// heading is never the title. The words go out unchanged.
const DRAFTED = {
  [ORIGINAL]: "## Why it matters\n\nThe first section of the drafted post.",
  [SUCCESSOR]: "## Why it matters now\n\nThe regenerated first section.",
};

test("a drafted post whose body starts at a `## ` section is published under the post's own title, with its words unchanged (red: the first section heading as the title)", async () => {
  const run = await runToThePublishCard({
    reviewDecision: approval([{ artifactId: ARTIFACT, representationRevisionId: SUCCESSOR }]),
    recordTitle: "  Ten ways to ship faster  ",
    words: DRAFTED,
  });
  expect(run.refusal).toBeNull();
  expect(run.draftCard.Title).toBe("Ten ways to ship faster");
  expect(run.draftInputs.postTitle).toBe("Ten ways to ship faster");
  expect(run.card.Title).toBe("Ten ways to ship faster");
  expect(run.publishInputs.postTitle).toBe("Ten ways to ship faster");
  expect(run.draftInputs.postHtml).toBe(HTML_OF(DRAFTED[SUCCESSOR]));
});

test("a post with no title of its own takes a leading `# ` heading of the approved words", async () => {
  const run = await runToThePublishCard({
    reviewDecision: approval([{ artifactId: ARTIFACT, representationRevisionId: SUCCESSOR }]),
    recordTitle: null,
  });
  expect(run.card.Title).toBe("The regenerated post");
  expect(run.publishInputs.postTitle).toBe("The regenerated post");
  expect(run.draftInputs.postHtml, "the heading stays in the HTML of the words").toBe(HTML_OF(WORDS[SUCCESSOR]));
});

test.each([
  ["Record title", "Record title"],
  [null, "The original post"],
])("a title from the record or heading bypasses the fallback and reaches both cards (%s)", async (recordTitle, expected) => {
  const run = await runToThePublishCard({
    reviewDecision: approval([{ artifactId: ARTIFACT, representationRevisionId: ORIGINAL }]),
    recordTitle,
    fallbackAnswer: "Must never be used",
  });
  expect(run.steps.slice(run.steps.indexOf(TITLE), run.steps.indexOf(CREATE))).toEqual([
    TITLE, TITLE_BRANCH, RESOLVED, HTML_STEP,
  ]);
  expect(run.steps).not.toContain(FALLBACK);
  expect(run.draftInputs.postTitle).toBe(expected);
  expect(run.publishInputs.postTitle).toBe(expected);
});

const untitled = {
  reviewDecision: approval([{ artifactId: ARTIFACT, representationRevisionId: ORIGINAL }]),
  recordTitle: "   ",
  words: DRAFTED,
};

test.each(["Latest title — C# & `code`", "Blog post"])("an untitled post passes the skill's answer %j unchanged to both publishing steps", async (fallbackAnswer) => {
  const run = await runToThePublishCard({ ...untitled, fallbackAnswer });
  expect(run.ownTitle).toBe("");
  expect(run.steps.slice(run.steps.indexOf(TITLE), run.steps.indexOf(CREATE))).toEqual([
    TITLE, TITLE_BRANCH, FALLBACK, RESOLVED, HTML_STEP,
  ]);
  expect(run.draftInputs.postTitle).toBe(fallbackAnswer);
  expect(run.draftCard.Title).toBe(fallbackAnswer);
  expect(run.publishInputs.postTitle).toBe(fallbackAnswer);
  expect(run.card.Title).toBe(fallbackAnswer);
  expect(run.draftInputs.postHtml).toBe(HTML_OF(DRAFTED[ORIGINAL]));
});

test("the model reached for an untitled post has only the two site reads and cannot write", async () => {
  const run = await runToThePublishCard({ ...untitled, fallbackAnswer: "Site title" });
  const lookup = run.steps.slice(run.steps.indexOf(TITLE), run.steps.indexOf(HTML_STEP))
    .map(node).filter((step) => step.component_type === "ApiNode");
  expect(lookup).toHaveLength(1);
  const [step] = lookup;
  expect(step.metadata.cinatra).toMatchObject({ riskClass: "read_only", publishes: false, requiresApproval: false });
  expect(step.data.toolbox_ids).toEqual([]);
  expect(step.metadata.cinatra.toolboxes).toBeUndefined();
  expect([...step.metadata.cinatra.tools].sort()).toEqual(["wordpress_site_tool_call", "wordpress_site_tools_list"]);
  expect(step.metadata.cinatra.tools).not.toContain("wordpress_site_tool_write");
});

test("an unreadable site leaves the title empty and the draft failure stops publication", async () => {
  const run = await runToThePublishCard({
    ...untitled,
    fallbackAnswer: "",
    draftAnswer: { draftStatus: "", draftPostId: "", draftAddress: "", summary: "No title." },
  });
  expect(run.steps).toContain(FALLBACK);
  expect(run.draftInputs.postTitle).toBe("");
  expect(run.draftCard.Title).toBe("");
  expect(run.stoppedAt).toBe("refuse_draft_not_created");
  expect(run.publishInputs).toBeNull();
});

/** Runs the flow for an approval of the SUCCESSOR with the record read behind
 *  the review answering `postRecord` and the content read answering `words`;
 *  answers the title and the words the run hands on (or the closing message
 *  that ended it) and the content reads it made. */
async function readStep({ postRecord, words = DRAFTED[SUCCESSOR] }) {
  const run = await runToThePublishCard({
    reviewDecision: approval([{ artifactId: ARTIFACT, representationRevisionId: SUCCESSOR }]),
    words: { [SUCCESSOR]: words },
    record: (artifactId, step) => (step === GATHER ? { artifactId, title: "T" } : postRecord),
  });
  const reads = run.reads.filter((r) => r.read === "content").map((r) => r.representationRevisionId);
  if (run.refusal !== null) return { result: null, refusal: run.refusal, reads };
  expect(run.failure).toBeNull();
  // These extraction cases stub an empty lookup answer, so the title must pass through unchanged.
  expect(run.draftInputs.postTitle).toBe(run.ownTitle);
  expect(run.publishInputs.postTitle).toBe(run.ownTitle);
  return { result: { title: run.publishInputs.postTitle, text: run.htmlInput }, refusal: null, reads };
}

const recordOf = (title) => ({ artifactId: ARTIFACT, title });

test("the title comes only from the record of the approved artifact; a record that is not it stops the run before the content read (red: a record of another artifact names the title, or the run goes on without the record)", async () => {
  expect((await readStep({ postRecord: recordOf("Mine") })).result.title).toBe("Mine");
  for (const postRecord of [
    { artifactId: "art-other", title: "Other" },
    null,
    [{ artifactId: ARTIFACT, title: "Mine" }],
    "not json",
    undefined,
    { title: "Mine" },
  ]) {
    const step = await readStep({ postRecord });
    expect(step.refusal, JSON.stringify(postRecord)).toBe(
      "The post's record could not be read after the review, so nothing is published; start the run again.",
    );
    expect(step.reads, `${JSON.stringify(postRecord)}: no content read`).toEqual([]);
  }
});

// The record's own title is plain text, not Markdown: the white space around
// it is removed as JavaScript's trim reads it (Unicode white space included),
// a title of white space only is no title (a leading `# ` heading is used),
// and a long title is kept whole (the flow does not cut it; the site's own
// ability decides any limit).
test.each([
  ["a title with spaces around it", "  Ten ways to ship  ", "Ten ways to ship"],
  ["a title of spaces only", " \t ", "The heading"],
  ["a title of U+00A0 only", "\u00A0", "The heading"],
  ["a title of Unicode white space only", "\u3000\u2003\uFEFF\u000B\u000C\u00A0", "The heading"],
  ["a title with Unicode white space around it", "\u3000Ten ways\u00A0\uFEFF", "Ten ways"],
  ["a title with U+00A0 inside it", "Ten\u00A0ways", "Ten\u00A0ways"],
  ["no title", null, "The heading"],
  ["a long title", "T".repeat(1000), "T".repeat(1000)],
])("the record's own title: %s", async (_, title, expected) => {
  const words = "# The heading\n\nThe body.";
  const step = await readStep({ postRecord: recordOf(title), words });
  expect(step.result.title).toBe(expected);
  expect(step.result.text, "the words go out unchanged").toBe(words);
});

test("a record title wins over a leading `# ` heading, and the heading stays in the words (the page shows it in its body)", async () => {
  const words = "# A heading of the words\n\nThe body.";
  const step = await readStep({ postRecord: recordOf("The record's title"), words });
  expect(step.result.title).toBe("The record's title");
  expect(step.result.text).toBe(words);
});

// A leading heading by the CommonMark rule for ATX headings: up to three spaces
// of indentation, `#` then a space, a tab or the end of the line; a closing
// run of `#` only after a space or a tab, followed by spaces or tabs only; a
// backslash escape made plain outside a code span. Only level one is a title.
test.each([
  ["# C#", "C#"],
  ["# C #", "C"],
  ["# C#  ", "C#"],
  ["# C ##  \t", "C"],
  ["# C \\#", "C #"],
  ["# foo #\\##", "foo ###"],
  ["# `a\\#` b", "`a\\#` b"],
  ["#\tC", "C"],
  ["   # C", "C"],
  ["    # C", ""],
  ["\t# C", ""],
  ["#C", ""],
  ["#", ""],
  ["# #", ""],
  ["## C", ""],
  ["### C", ""],
  ["\n\n# After blank lines\n\nbody", "After blank lines"],
  [" \n# Later", "Later"],
  ["\t\n# Later", "Later"],
  [" \t \r\n\t\n# Later", "Later"],
  ["Intro\n# Later", ""],
  ["# Windows\r\n\r\nbody", "Windows"],
  // Code spans: a span closes only at a backtick run of exactly its own length,
  // an escaped backtick opens none, an unclosed run is plain text.
  ["# \\``\\#`", "``\\#`"],
  ["# ``a`\\#`` \\#", "``a`\\#`` #"],
  ["# `a \\# b", "`a # b"],
  ["# a ` \\# ``b\\#``", "a ` # ``b\\#``"],
  ["# a `b``c` \\!", "a `b``c` !"],
  ["# ```a``b```\\#", "```a``b```#"],
  ["# `` ` `` \\[", "`` ` `` ["],
  ["# \\\\#", "\\#"],
  ["# x \\", "x \\"],
  ["# C\\", "C\\"],
  ["# \u00e9\\*\u00fc `\\*`", "\u00e9*\u00fc `\\*`"],
  ["#   C  #  ", "C"],
  ["  #\tC\t#\t", "C"],
])("with no record title, the words %j give the title %j", async (words, expected) => {
  const step = await readStep({ postRecord: recordOf(null), words });
  expect(step.result.title).toBe(expected);
  expect(step.result.text).toBe(words);
});

// CommonMark names its white space exactly: a blank line holds only spaces
// (U+0020) and tabs (U+0009); the indent is up to three spaces; the separator
// after `#` and before a closing run is a space or a tab. Any other Unicode
// white space is CONTENT. As a first line it is not blank, so a heading behind
// it is not the leading heading and the local title is empty.
const UNICODE_WHITE_SPACE = [
  ["U+00A0", "\u00A0"],
  ["U+2003", "\u2003"],
  ["U+FEFF", "\uFEFF"],
  ["U+3000", "\u3000"],
  ["U+000B", "\u000B"],
  ["U+000C", "\u000C"],
];
test.each(UNICODE_WHITE_SPACE)(
  "with no record title, a first line of %s alone is not blank, so `# Later` behind it is no title (red: trim or \\s reading it as blank)",
  async (_, ws) => {
    for (const words of [`${ws}\n# Later`, `${ws}${ws}\n\n# Later`, ` ${ws}\t\n# Later`]) {
      const step = await readStep({ postRecord: recordOf(null), words });
      expect(step.result.title, JSON.stringify(words)).toBe("");
      expect(step.result.text).toBe(words);
    }
  },
);
test.each(UNICODE_WHITE_SPACE)(
  "with no record title, %s in and around a heading is content, never an indent or a separator",
  async (_, ws) => {
    const cases = [
      [`${ws}# C`, ""], // not an indent: the line does not start with `#`
      [`#${ws}C`, ""], // not the space or tab `#` needs: no heading
      [`# C${ws}`, `C${ws}`], // not trailing space or tab: kept
      [`# ${ws}C`, `${ws}C`], // not leading space or tab: kept
      [`# C${ws}#`, `C${ws}#`], // not the space or tab a closing run needs
      [`# C #${ws}`, `C #${ws}`], // not the space or tab a closing run may end with
      [`# ${ws}`, ""], // a title of white space only shows nothing: no title
    ];
    for (const [words, expected] of cases) {
      const step = await readStep({ postRecord: recordOf(null), words });
      expect(step.result.title, JSON.stringify(words)).toBe(expected);
      expect(step.result.text).toBe(words);
    }
  },
);

test("with no record title, U+2028 inside the heading line is content of that line (red: the heading lost to a line break CommonMark does not have)", async () => {
  const words = "# One\u2028Two\n\nbody";
  const step = await readStep({ postRecord: recordOf(null), words });
  expect(step.result.title).toBe("One\u2028Two");
});

test("the record read is the host's artifacts_get of the artifact under review, right behind the review and in front of the flow's check of the answer, feeding the check's postRecord; no step runs package code (red: a code step, a record read behind the read of the words, or a read in front of the check)", () => {
  const record = node(RECORD);
  expect(record.data.tool).toBe("artifacts_get");
  expect(record.data.result_input_passthrough).toBeUndefined();
  expect(record.metadata.cinatra.riskClass).toBe("read_only");
  const out = (id, branch) =>
    oas.control_flow_connections
      .filter((e) => refOf(e.from_node) === id && (branch === undefined || e.from_branch === branch))
      .map((e) => refOf(e.to_node));
  expect(oas.control_flow_connections.filter((e) => refOf(e.to_node) === RECORD).map((e) => refOf(e.from_node))).toEqual([REVIEW]);
  expect(out(REVIEW)).toEqual([RECORD]);
  expect(out(RECORD)).toEqual([WRAP]);
  expect(out(WRAP)).toEqual([CHECK]);
  expect(out(CHECK)).toEqual([BRANCH]);
  expect(out(BRANCH, "approved"), "only an approval goes on to the content read").toEqual([READ]);
  expect(oas.control_flow_connections.filter((e) => refOf(e.to_node) === READ).map((e) => refOf(e.from_node))).toEqual([BRANCH]);
  expect(out(READ)).toEqual([TITLE_WRAP]);
  expect(out(TITLE_WRAP)).toEqual([TITLE]);
  expect(out(TITLE)).toEqual([TITLE_BRANCH]);
  expect(node(WRAP).component_type).toBe("PluginTemplateNode");
  expect(node(CHECK).component_type).toBe("PluginExtractNode");
  expect(node(BRANCH).component_type).toBe("BranchingNode");
  expect(node(TITLE_WRAP).component_type).toBe("PluginTemplateNode");
  expect(node(TITLE).component_type).toBe("PluginExtractNode");
  for (const id of [CHECK, TITLE]) expect(node(id).retry, `${id} asks no model to repair its text`).toBe(false);
  const recordArtifact = oas.data_flow_connections
    .filter((e) => refOf(e.destination_node) === RECORD && e.destination_input === "postArtifactId")
    .map((e) => `${refOf(e.source_node)}.${e.source_output}`);
  expect(recordArtifact, "the artifact under review").toEqual([`${START}.postArtifactId`]);
  const intoWrap = oas.data_flow_connections
    .filter((e) => refOf(e.destination_node) === WRAP)
    .map((e) => `${e.destination_input}<-${refOf(e.source_node)}.${e.source_output}`);
  expect(intoWrap.sort()).toEqual(
    [
      `postArtifactId<-${START}.postArtifactId`,
      `postRecord<-${RECORD}.artifact`,
      `reviewDecision<-${REVIEW}.reviewDecision`,
    ].sort(),
  );
  expect(ALL_STEPS.filter((id) => node(id).data?.tool === "extension_tool"), "no step runs package code").toEqual([]);
  expect(Object.hasOwn(manifest.cinatra, "tools"), "the manifest declares no tool module").toBe(false);
  expect(existsSync(new URL("../cinatra/tools", import.meta.url)), "the package ships no tool module").toBe(false);
});

// The closing steps and the sentence each ends the run with.
const NOT_APPROVED = "review_not_approved";
const NO_REVISION = "review_names_no_revision";
const OTHER_ARTIFACT = "review_approved_other_artifact";
const ENDINGS = {
  [NOT_APPROVED]: "The review of the post was not approved, so nothing is published.",
  [NO_REVISION]: "The review's answer names no approved revision of the post, so nothing is published.",
  [OTHER_ARTIFACT]: "The review approved an artifact other than the post under review, so nothing is published.",
  post_under_review_missing:
    "The post under review did not reach this step, so nothing is published; start the run again.",
  post_record_missing:
    "The post's record could not be read after the review, so nothing is published; start the run again.",
};

const envelope = (approved, review) => JSON.stringify({ ...(approved === undefined ? {} : { approved }), review });
const THE_TARGET = [{ artifactId: ARTIFACT, representationRevisionId: SUCCESSOR }];

const NO_APPROVED_REVISION = [
  ["a legacy rejection", rejection(THE_TARGET), NOT_APPROVED],
  ["a decline", envelope(false, { envelopeVersion: 1, decision: "rejected", targets: THE_TARGET }), NOT_APPROVED],
  ["an approval marker that is not true", envelope(1, { envelopeVersion: 1, decision: "approved", targets: THE_TARGET }), NOT_APPROVED],
  ["an approved decision without the marker", envelope(undefined, { envelopeVersion: 1, decision: "approved", targets: THE_TARGET }), NOT_APPROVED],
  ["an empty answer", "", NO_REVISION],
  ["an answer that is not JSON", "[Approved by operator]", NO_REVISION],
  ["an answer that is JSON followed by more text", `${approval(THE_TARGET)} and more`, NO_REVISION],
  ["an answer that is not an object", JSON.stringify(THE_TARGET), NO_REVISION],
  ["an answer whose review is not an object", JSON.stringify({ approved: true, review: "approved" }), NO_REVISION],
  ["an approval marker without the approved decision", envelope(true, { envelopeVersion: 1, decision: "rejected", targets: [] }), NOT_APPROVED],
  ["an approval of another envelope version", envelope(true, { envelopeVersion: 2, decision: "approved", targets: THE_TARGET }), NO_REVISION],
  ["an approval whose envelope version is text", envelope(true, { envelopeVersion: "1", decision: "approved", targets: THE_TARGET }), NO_REVISION],
  ["an approval with no target", approval([]), NO_REVISION],
  ["an approval whose targets are not a list", envelope(true, { envelopeVersion: 1, decision: "approved", targets: THE_TARGET[0] }), NO_REVISION],
  [
    "an approval with two targets",
    approval([
      { artifactId: ARTIFACT, representationRevisionId: ORIGINAL },
      { artifactId: ARTIFACT, representationRevisionId: SUCCESSOR },
    ]),
    NO_REVISION,
  ],
  ["an approval whose target is not an object", approval([SUCCESSOR]), NO_REVISION],
  ["an approval whose target has no revision", approval([{ artifactId: ARTIFACT }]), NO_REVISION],
  ["an approval whose revision is blank", approval([{ artifactId: ARTIFACT, representationRevisionId: " " }]), NO_REVISION],
  ["an approval whose revision is U+00A0 only", approval([{ artifactId: ARTIFACT, representationRevisionId: "\u00a0\ufeff" }]), NO_REVISION],
  ["an approval whose revision is not text", approval([{ artifactId: ARTIFACT, representationRevisionId: 7 }]), NO_REVISION],
  ["an approval whose target artifact is blank", approval([{ artifactId: "\t", representationRevisionId: SUCCESSOR }]), NO_REVISION],
  [
    "an approval of another revision as well",
    approval([
      { artifactId: ARTIFACT, representationRevisionId: SUCCESSOR },
      { artifactId: "art-other", representationRevisionId: "rev-other" },
    ]),
    NO_REVISION,
  ],
  ["an approval of another artifact", approval([{ artifactId: "art-other", representationRevisionId: SUCCESSOR }]), OTHER_ARTIFACT],
  ["an approval of the artifact with other spacing", approval([{ artifactId: ` ${ARTIFACT}`, representationRevisionId: SUCCESSOR }]), OTHER_ARTIFACT],
];

test.each(NO_APPROVED_REVISION)(
  "%s FAILS the run at the flow's check of the answer, with the refusal's sentence through run_refuse: behind the pause the only read is the one read-only record read, then no content read, no card opens, the write-back is never called and the site is never reached (red: a content read, a card, a write or a publish, or a run that ends without failing)",
  async (_, reviewDecision, ending) => {
    const run = await runToThePublishCard({ reviewDecision });
    expect(run.steps, "the run fails at the check of the answer, in the run_refuse step in front of the closing message").toEqual([
      GATHER,
      REVIEW,
      RECORD,
      WRAP,
      CHECK,
      BRANCH,
      REFUSAL_OF(ending),
    ]);
    expect(run.reads, "the read in front of the review and the one record read behind it; no content read").toEqual([
      PRE_REVIEW_READ,
      RECORD_READ,
    ]);
    expect(run.readsAfterReview, "behind the pause exactly one read, and it only reads").toEqual([RECORD_READ]);
    expect(run.calls, "the host tools called: the two record reads and the refusal, nothing else").toEqual([
      { step: GATHER, tool: "artifacts_get" },
      { step: RECORD, tool: "artifacts_get" },
      { step: REFUSAL_OF(ending), tool: REFUSE_TOOL },
    ]);
    // The store write and the site are reached only through the steps that name
    // them (the write-back's objects_update, the publishing step's site tools);
    // none of those steps is reached.
    expect(SITE_TOOLS.length, "the site tools the manifest consumes").toBe(3);
    expect(STEPS_THAT_WRITE_THE_STORE).toEqual([WRITE]);
    expect(STEPS_THAT_REACH_THE_SITE).toEqual([FALLBACK, CREATE, PUBLISH]);
    for (const id of [...STEPS_THAT_WRITE_THE_STORE, ...STEPS_THAT_REACH_THE_SITE, HTML_STEP, READ]) {
      expect(run.steps, `${id} is never reached`).not.toContain(id);
    }
    expect(run.calls.filter((c) => c.tool === "objects_update"), "objects_update is never called").toEqual([]);
    expect(run.stoppedAt).toBe(REFUSAL_OF(ending));
    expect(run.steps, "the closing message is not reached: the run failed in front of it").not.toContain(ending);
    expect(run.publishInputs).toBeNull();
    expect(run.card).toBeNull();
    expect(run.failure, "the run fails with the host's refusal").toBeInstanceOf(RunRefused);
    expect(run.failure.status).toBe(403);
    expect(run.failure.sentence).toBe(ENDINGS[ending]);
    expect(run.refusal).toBe(ENDINGS[ending]);
    expect(run.refusal, "the answer's sentence, never the record's").not.toBe(RECORD_REFUSAL);
  },
);

test.each(NO_APPROVED_REVISION)(
  "%s: if the run_refuse call ever answers success, the run still ends at the closing message with the same sentence, and nothing is read, written or published (the fallback)",
  async (_, reviewDecision, ending) => {
    const run = await runToThePublishCard({ reviewDecision, refuseCall: "answers" });
    expect(run.steps).toEqual([GATHER, REVIEW, RECORD, WRAP, CHECK, BRANCH, REFUSAL_OF(ending), ending]);
    expect(run.reads).toEqual([PRE_REVIEW_READ, RECORD_READ]);
    expect(run.calls).toEqual([
      { step: GATHER, tool: "artifacts_get" },
      { step: RECORD, tool: "artifacts_get" },
      { step: REFUSAL_OF(ending), tool: REFUSE_TOOL },
    ]);
    expect(run.stoppedAt).toBe(ending);
    expect(run.failure).toBeNull();
    expect(run.refusal).toBe(ENDINGS[ending]);
    expect(run.card).toBeNull();
    expect(run.publishInputs).toBeNull();
  },
);

test("a blank artifact under review ends the run at the check, with its own sentence, before the answer is read further (the start input is required; the check refuses a blank one all the same)", async () => {
  for (const postArtifactId of ["", " \t"]) {
    const run = await runToThePublishCard({ reviewDecision: approval(THE_TARGET), postArtifactId });
    expect(run.stoppedAt).toBe(REFUSAL_OF("post_under_review_missing"));
    expect(run.failure).toBeInstanceOf(RunRefused);
    expect(run.refusal).toBe(ENDINGS.post_under_review_missing);
    expect(run.reads.filter((r) => r.read === "content")).toEqual([]);
  }
});

test("every refusal branch goes to a run_refuse step with its closing message's exact sentence, then to that closing message; every sentence is one plain sentence within the host's bounds (red: a branch straight to a closing message, a sentence that differs, or a sentence the host would not repeat)", () => {
  const branch = node(BRANCH);
  const refusals = oas.control_flow_connections
    .filter((e) => refOf(e.from_node) === BRANCH && e.from_branch !== "approved")
    .map((e) => refOf(e.to_node));
  expect(refusals.sort()).toEqual(Object.keys(ENDINGS).map(REFUSAL_OF).sort());
  const endings = [];
  for (const id of refusals) {
    const refusal = node(id);
    expect(refusal.component_type, id).toBe("ApiNode");
    expect(refusal.url).toBe(node(RECORD).url);
    expect(refusal.http_method).toBe(node(RECORD).http_method);
    expect(refusal.data.tool).toBe(REFUSE_TOOL);
    expect(refusal.data.agent_run_id).toBe(node(RECORD).data.agent_run_id);
    expect(Object.keys(refusal.data).sort()).toEqual(["agent_run_id", "input", "tool"]);
    expect(refusal.metadata.cinatra.riskClass).toBe("read_only");
    const runId = oas.data_flow_connections
      .filter((e) => refOf(e.destination_node) === id)
      .map((e) => `${e.destination_input}<-${refOf(e.source_node)}.${e.source_output}`);
    expect(runId, `${id} is given the run id only`).toEqual([`cinatra_run_id<-${START}.cinatra_run_id`]);
    const next = oas.control_flow_connections.filter((e) => refOf(e.from_node) === id).map((e) => refOf(e.to_node));
    expect(next.length, `${id} has one way on`).toBe(1);
    expect(refusal.data.input, `${id} fails the run with its closing message's sentence`).toEqual({
      sentence: node(next[0]).message,
    });
    endings.push(next[0]);
  }
  expect(endings.sort()).toEqual(Object.keys(ENDINGS).sort());
  expect(branch.branches.sort()).toEqual(["approved", "default", "no-artifact", "no-record", "not-approved", "other-artifact"]);
  for (const id of endings) {
    const ending = node(id);
    expect(ending.component_type).toBe("OutputMessageNode");
    expect(ending.message).toBe(ENDINGS[id]);
    expect(ending.message).toMatch(/nothing is published/);
    expect(ending.message.length).toBeLessThanOrEqual(400);
    expect(ending.message).not.toMatch(/[\r\n\u2028\u2029{}]/);
    expect(ending.message).not.toMatch(/\//);
    expect(ending.message).not.toMatch(/[A-Za-z0-9_-]{40,}/);
    expect(ending.message.trim()).toBe(ending.message);
    expect(ending.message).not.toMatch(/\.(?:[cm]?js|tsx?|jsx):\d/);
    expect(ending.message).not.toMatch(/node_modules|file:|sk-|bearer|api[_-]?key/i);
  }
});

// What a failing record read does behind a REFUSED review. The flow has no
// failure branch on a step, so the read's own error ends the run before the
// check could refuse on the answer: the person gets the read error, not the
// refusal. Nothing is published either way. The README says so.
test("a record read that fails behind a refused review ends the run with the read's own error, before the check: still no content read, no card, no write (a stated limit)", async () => {
  const fault = new Error("artifacts_get: down");
  const run = await runToThePublishCard({
    reviewDecision: rejection([{ artifactId: ARTIFACT, representationRevisionId: SUCCESSOR }]),
    record: (artifactId, step) => {
      if (step === GATHER) return { artifactId, title: "T" };
      throw fault;
    },
  });
  expect(run.steps).toEqual([GATHER, REVIEW, RECORD]);
  expect(run.failure).toBe(fault);
  expect(run.refusal).toBeNull();
  expect(run.reads).toEqual([PRE_REVIEW_READ, RECORD_READ]);
  expect(run.steps).not.toContain(READ);
  expect(run.steps).not.toContain(PUBLISH);
  expect(run.card).toBeNull();
  expect(run.calls.filter((c) => c.tool === "objects_update")).toEqual([]);
});

// The record is read twice: in front of the review by gather_review_target (it
// builds the target set; the answer is not used afterwards) and right behind the
// review by read_post_record (it feeds the title). These cases let the first read
// answer and make only the second one fail or answer something unusable, so they
// reach the step the name says.
const APPROVED_SUCCESSOR = approval([{ artifactId: ARTIFACT, representationRevisionId: SUCCESSOR }]);
const RECORD_REFUSAL =
  "The post's record could not be read after the review, so nothing is published; start the run again.";
const ownRecord = (artifactId) => ({ artifactId, title: "The post's own title", objectType: "@cinatra-ai/blog-post-artifact:post" });

test("after a valid approval, a record read that FAILS behind the review (the pre-review read answered) stops the run as a failure before the content read and the card (red: the run reads the words or opens the card, or the failure is swallowed)", async () => {
  const fault = new Error("artifacts_get: the artifact is not one this run's organisation can see");
  const run = await runToThePublishCard({
    reviewDecision: APPROVED_SUCCESSOR,
    record: (artifactId, step) => {
      if (step === GATHER) return ownRecord(artifactId);
      throw fault;
    },
  });
  expect(run.steps, "the run went through the review to the record read behind it").toEqual([GATHER, REVIEW, RECORD]);
  expect(run.recordOutcomes, "the pre-review read answered; the post-review read was made and failed").toEqual([
    { step: GATHER, ok: true },
    { step: RECORD, ok: false },
  ]);
  expect(run.reads, "the record before the review, the record behind it (attempted), no content read").toEqual([
    PRE_REVIEW_READ,
    RECORD_READ,
  ]);
  expect(run.calls).toEqual([
    { step: GATHER, tool: "artifacts_get" },
    { step: RECORD, tool: "artifacts_get" },
  ]);
  expect(run.steps).not.toContain(READ);
  expect(run.steps).not.toContain(PUBLISH);
  expect(run.steps).not.toContain(WRITE);
  expect(run.calls.filter((c) => c.tool === "objects_update")).toEqual([]);
  // The run ends with the host's own error, thrown on as a failure: no refusal
  // text of the pack, no card, nothing published.
  expect(run.failure).toBe(fault);
  expect(run.failure.message).toBe("artifacts_get: the artifact is not one this run's organisation can see");
  expect(run.refusal).toBeNull();
  expect(run.stoppedAt).toBe(RECORD);
  expect(run.card).toBeNull();
  expect(run.publishInputs).toBeNull();
});

test.each([
  ["nothing (null)", () => null],
  ["text that is not JSON", () => "not json"],
  ["a list", (artifactId) => [ownRecord(artifactId)]],
  ["the record of another artifact", () => ownRecord("art-other")],
])(
  "after a valid approval, a record read behind the review that answers %s (the pre-review read answered normally) fails the run at the check with the record's sentence, before the content read and the card (red: the run goes on without the record)",
  async (_, unusable) => {
    const run = await runToThePublishCard({
      reviewDecision: APPROVED_SUCCESSOR,
      record: (artifactId, step) => (step === GATHER ? ownRecord(artifactId) : unusable(artifactId)),
    });
    expect(run.steps, "through the review and the record read behind it, to the check").toEqual([
      GATHER,
      REVIEW,
      RECORD,
      WRAP,
      CHECK,
      BRANCH,
      REFUSAL_OF("post_record_missing"),
    ]);
    expect(run.recordOutcomes, "both record reads answered; the second answer is the unusable one").toEqual([
      { step: GATHER, ok: true },
      { step: RECORD, ok: true },
    ]);
    expect(run.reads, "the record before the review, the record behind it, no content read").toEqual([
      PRE_REVIEW_READ,
      RECORD_READ,
    ]);
    expect(run.steps).not.toContain(PUBLISH);
    expect(run.steps).not.toContain(WRITE);
    expect(run.calls.filter((c) => c.tool === "objects_update")).toEqual([]);
    expect(run.steps).not.toContain(READ);
    expect(run.stoppedAt).toBe(REFUSAL_OF("post_record_missing"));
    expect(run.failure).toBeInstanceOf(RunRefused);
    expect(run.card).toBeNull();
    expect(run.publishInputs).toBeNull();
    expect(run.refusal).toBe(RECORD_REFUSAL);
  },
);

test("a record read that fails BEFORE the review stops the run at the pre-review step: no review, no later step", async () => {
  const fault = new Error("artifacts_get: down");
  const run = await runToThePublishCard({
    reviewDecision: APPROVED_SUCCESSOR,
    record: () => {
      throw fault;
    },
  });
  expect(run.steps).toEqual([GATHER]);
  expect(run.recordOutcomes).toEqual([{ step: GATHER, ok: false }]);
  expect(run.failure).toBe(fault);
  expect(run.stoppedAt).toBe(GATHER);
});

test("a title changed while the review is open is the title that goes out: title A when the review opened, title B behind it, and B reaches the card and the publishing step (red: the title taken from the read in front of the review)", async () => {
  const run = await runToThePublishCard({
    reviewDecision: APPROVED_SUCCESSOR,
    record: (artifactId, _step, afterReview) => ({
      artifactId,
      title: afterReview ? "Title B, behind the review" : "Title A, when the review opened",
    }),
  });
  expect(run.refusal).toBeNull();
  expect(run.card.Title).toBe("Title B, behind the review");
  expect(run.publishInputs.postTitle).toBe("Title B, behind the review");
  expect(JSON.stringify(run.publishInputs), "nothing of the title from before the review goes out").not.toMatch(/Title A/);
});

test("the publishing step and the write-back take the approved artifact and revision from the read, never from the start inputs (red: a start edge into either)", () => {
  const into = (id, name) =>
    oas.data_flow_connections
      .filter((e) => refOf(e.destination_node) === id && e.destination_input === name)
      .map((e) => `${refOf(e.source_node)}.${e.source_output}`);
  expect(into(PUBLISH, "postArtifactId")).toEqual([`${READ}.artifactId`]);
  expect(into(PUBLISH, "postRepresentationRevisionId")).toEqual([`${READ}.representationRevisionId`]);
  expect(into(PUBLISH, "postText"), "no copy of the words goes into the publishing step").toEqual([]);
  expect(into(PUBLISH, "truncated"), "the publishing step sends no body, so it takes no read state").toEqual([]);
  expect(into(PUBLISH, "postTitle")).toEqual([`${RESOLVED}.output`]);
  expect(into(PUBLISH, "postHtml"), "the publishing step sends no body: the draft holds it").toEqual([]);
  expect(into(PUBLISH, "draftPostId"), "the publishing step makes public the draft the draft step created").toEqual([`${CREATE}.draftPostId`]);
  expect(into(CREATE, "postText"), "no copy of the words goes into the draft step").toEqual([]);
  expect(into(CREATE, "truncated")).toEqual([`${READ}.truncated`]);
  expect(into(CREATE, "postTitle")).toEqual([`${RESOLVED}.output`]);
  expect(into(CREATE, "postHtml"), "the body is the HTML step's answer").toEqual([`${HTML_STEP}.postHtml`]);
  expect(into(HTML_STEP, "postText"), "the HTML step writes the approved words").toEqual([`${READ}.text`]);
  expect(writeTargetSource()).toEqual([`${READ}.artifactId`]);
  const cardInputs = (id) => (node(id).metadata.cinatra.publishRows ?? []).map((r) => r.input);
  expect(cardInputs(CREATE)).toEqual(["postTitle", "postHtml"]);
  expect(cardInputs(PUBLISH)).toEqual(["postTitle", "draftPostId", "draftAddress", "declineNote"]);
});

test("the read is the host's own content read of the approved revision, bound to the post type, behind the check (red: package code, a revision from the start inputs, or a read in front of the check)", () => {
  const read = node(READ);
  expect(read.component_type).toBe("ApiNode");
  expect(read.url).toBe("{{CINATRA_BASE_URL}}/api/agents/passthrough");
  expect(read.data.tool).toBe("artifact_content_read");
  expect(read.data.input).toEqual({
    artifactId: "{{ artifactId }}",
    representationRevisionId: "{{ representationRevisionId }}",
    objectType: "@cinatra-ai/blog-post-artifact:post",
  });
  expect(read.data.agent_run_id).toBe("{{ cinatra_run_id }}");
  expect(read.metadata.cinatra.riskClass).toBe("read_only");
  expect(read.outputs.map((o) => o.title)).toEqual(["artifactId", "representationRevisionId", "text", "truncated"]);
  expect(manifest.cinatra.consumes.map((c) => c.primitive)).toContain("artifact_content_read");
});

test("a failed content read ends the run as a failure with the read's own error, never turned into a refusal, before the card", async () => {
  const fault = new Error("artifact_content_read: representation rev-successor of art-post-1 does not resolve");
  const run = await runToThePublishCard({
    reviewDecision: approval([{ artifactId: ARTIFACT, representationRevisionId: SUCCESSOR }]),
    contentRead: async () => {
      throw fault;
    },
  });
  expect(run.failure).toBe(fault);
  expect(run.refusal).toBeNull();
  expect(run.stoppedAt).toBe(READ);
  expect(run.steps).not.toContain(HTML_STEP);
  expect(run.card).toBeNull();
  expect(run.calls.filter((c) => c.tool === "objects_update")).toEqual([]);
});

// THE DRAFT FIRST (cinatra-ai/cinatra#6394). The application's former WordPress
// publishing created the post as a draft; a person made it public later. The
// flow keeps that: the draft step behind the first card creates the draft, and
// only the publishing step behind the SECOND card makes it public. The flow's
// own check of the site's answer (draft_check) lets the run go on only when the
// site reported the status draft and an id; the model step declares no outcome
// of its own. Every other answer fails the run before the second card, with a
// sentence that is true for that answer.

test("a created draft goes on to the second card, which shows the title and the draft the publishing step makes public (red: the second card shows another draft, or the run publishes without it)", async () => {
  const run = await runToThePublishCard({
    reviewDecision: approval([{ artifactId: ARTIFACT, representationRevisionId: SUCCESSOR }]),
  });
  expect(run.refusal).toBeNull();
  expect(run.steps.slice(-5)).toEqual([CREATE, DRAFT_WRAP, DRAFT_CHECK, DRAFT_BRANCH, PUBLISH]);
  expect(run.card).toEqual({
    Title: "The post's own title",
    "Draft id on the site": DRAFT_CREATED.draftPostId,
    "Draft address": DRAFT_CREATED.draftAddress,
    "If you do not publish": DECLINE_NOTE("501"),
  });
  expect(run.publishInputs.draftPostId).toBe(DRAFT_CREATED.draftPostId);
  expect(Object.hasOwn(run.publishInputs, "postHtml"), "the body is not sent a second time").toBe(false);
});

const NOT_CREATED = "The post could not be created as a draft on the site, so nothing is published.";
const UNCONFIRMED = (status, id) =>
  `The site did not confirm the new post as a draft (it reported the status ${status} for post ${id}), so the post may already be visible on the site: check post ${id} there before you run this agent again.`;

test.each([
  ["no post (the failure envelope)", { draftStatus: "", draftPostId: "", draftAddress: "", summary: "The site refused." }, "refuse_draft_not_created", NOT_CREATED],
  ["no answer at all", {}, "refuse_draft_not_created", NOT_CREATED],
  ["the status publish", { draftStatus: "publish", draftPostId: "77", draftAddress: "https://site.example/p77", summary: "" }, "refuse_draft_unconfirmed", UNCONFIRMED("publish", "77")],
  ["no status, with an id", { draftStatus: "", draftPostId: "78", draftAddress: "", summary: "" }, "refuse_draft_unconfirmed", UNCONFIRMED("none reported", "78")],
  ["the status Draft (not exactly draft)", { draftStatus: "Draft", draftPostId: "79", draftAddress: "", summary: "" }, "refuse_draft_unconfirmed", UNCONFIRMED("Draft", "79")],
  ["the status draft with a blank id", { draftStatus: "draft", draftPostId: "  ", draftAddress: "", summary: "" }, "refuse_draft_unconfirmed", UNCONFIRMED("draft", "none reported")],
  ["a status and an id no sentence should repeat", { draftStatus: "pub lish <b>", draftPostId: "80; drop", draftAddress: "", summary: "" }, "refuse_draft_unconfirmed", UNCONFIRMED("an unreadable status", "an unreadable id")],
])(
  "a site answer with %s FAILS the run before the second card with a sentence that is true for it: the publishing step and the write-back are never reached (red: a second card without a confirmed draft, or \"nothing is published\" for a post that may be visible)",
  async (_label, draftAnswer, refusalStep, sentence) => {
    const run = await runToThePublishCard({
      reviewDecision: approval([{ artifactId: ARTIFACT, representationRevisionId: SUCCESSOR }]),
      draftAnswer,
    });
    expect(run.draftCard, "the first card was shown").not.toBeNull();
    expect(run.steps.slice(-5)).toEqual([CREATE, DRAFT_WRAP, DRAFT_CHECK, DRAFT_BRANCH, refusalStep]);
    expect(run.failure).toBeInstanceOf(RunRefused);
    expect(run.refusal).toBe(sentence);
    if (refusalStep === "refuse_draft_unconfirmed") expect(run.refusal).not.toMatch(/nothing is published/);
    expect(run.card, "no second card opens").toBeNull();
    expect(run.publishInputs).toBeNull();
    expect(run.steps).not.toContain(PUBLISH);
    expect(run.steps).not.toContain(WRITE);
  },
);

test("when the run-refuse call ever answers success, a post the site did not confirm as a draft still ends with a message that it may be visible (red: the fallback says nothing is published)", async () => {
  const run = await runToThePublishCard({
    reviewDecision: approval([{ artifactId: ARTIFACT, representationRevisionId: SUCCESSOR }]),
    draftAnswer: { draftStatus: "publish", draftPostId: "77", draftAddress: "", summary: "" },
    refuseCall: "answers",
  });
  expect(run.stoppedAt).toBe("draft_unconfirmed");
  expect(run.refusal).toMatch(/may already be visible on the site/);
  expect(run.refusal).not.toMatch(/nothing is published/);
});
