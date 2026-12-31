// The definition this agent ships: which flow it is, which steps it has, what each
// step calls, what its start step asks a person, what the run ends on and how the
// steps are connected. A change of the flow changes this file in the same pull request.

import { test } from "vitest";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const oas = JSON.parse(readFileSync(join(root, "cinatra/oas.json"), "utf8"));
const refs = oas.$referenced_components;
const cinatra = oas.metadata.cinatra;
const titlesAndTypes = (list) => Object.fromEntries(list.map((entry) => [entry.title, entry.type]));
const stepsOf = (type) => Object.entries(refs).filter(([, step]) => step.component_type === type);

// The connections as sorted text, so that their place in the file does not count.
const dataWires = oas.data_flow_connections
  .map((c) => `${c.source_node.$component_ref}.${c.source_output} > ${c.destination_node.$component_ref}.${c.destination_input}`)
  .sort();
const controlWires = oas.control_flow_connections
  .map((c) => c.from_node.$component_ref + (c.from_branch ? "." + c.from_branch : "") + " > " + c.to_node.$component_ref)
  .sort();

test("the definition is an Agent Spec 26.1.0 flow that names this package", () => {
  assert.equal(oas.agentspec_version, "26.1.0");
  assert.equal(oas.component_type, "Flow");
  assert.equal(pkg.name, "@cinatra-ai/blog-wordpress-publish-agent");
  assert.equal(cinatra.packageName, pkg.name);
});

test("the flow asks for this model and nothing else", () => {
  assert.deepEqual(cinatra.llm, { preferredProvider: "openai", preferredModel: "gpt-5.5" });
});

test("the flow declares no toolboxes and no screen, and the package no tool module and no field renderer", () => {
  assert.equal(cinatra.toolboxes, undefined);
  assert.equal(cinatra.hitlScreens, undefined);
  assert.equal(pkg.cinatra.tools, undefined);
  assert.equal(pkg.cinatra.fieldRenderers, undefined);
});

// A flow inside this flow would be a step of its own here.
test("the flow has exactly these steps", () => {
  const types = Object.fromEntries(Object.entries(refs).map(([id, step]) => [id, step.component_type]));
  assert.deepEqual(types, {
    "start": "StartNode",
    "gather_review_target": "ApiNode",
    "review_post": "InputMessageNode",
    "read_post_record": "ApiNode",
    "review_answer_wrap": "PluginTemplateNode",
    "review_answer_check": "PluginExtractNode",
    "review_answer_branch": "BranchingNode",
    "refuse_review_not_approved": "ApiNode",
    "review_not_approved": "OutputMessageNode",
    "refuse_review_approved_other_artifact": "ApiNode",
    "review_approved_other_artifact": "OutputMessageNode",
    "refuse_post_under_review_missing": "ApiNode",
    "post_under_review_missing": "OutputMessageNode",
    "refuse_post_record_missing": "ApiNode",
    "post_record_missing": "OutputMessageNode",
    "refuse_review_names_no_revision": "ApiNode",
    "review_names_no_revision": "OutputMessageNode",
    "read_post_text": "ApiNode",
    "post_title_wrap": "PluginTemplateNode",
    "post_title": "PluginExtractNode",
    "title_branch": "BranchingNode",
    "write_post_html": "ApiNode",
    "create_draft": "ApiNode",
    "draft_check_wrap": "PluginTemplateNode",
    "draft_check": "PluginExtractNode",
    "draft_branch": "BranchingNode",
    "refuse_draft_not_created": "ApiNode",
    "draft_not_created": "OutputMessageNode",
    "refuse_draft_unconfirmed": "ApiNode",
    "draft_unconfirmed": "OutputMessageNode",
    "publish": "ApiNode",
    "published_site_wrap": "PluginTemplateNode",
    "published_site": "PluginExtractNode",
    "write_address": "ApiNode",
    "end": "EndNode"
  });
});

// The model steps, each with the tools it is offered.
const MODEL_STEPS = {
  "write_post_html": {
    "tools": [
      "shell",
      "container_skills"
    ],
    "toolbox_ids": []
  },
  "create_draft": {
    "tools": [
      "wordpress_site_tools_list",
      "wordpress_site_tool_write"
    ]
  },
  "publish": {
    "tools": [
      "wordpress_site_tools_list",
      "wordpress_site_tool_write"
    ]
  }
};

test("the model steps call the application's model bridge under this agent's id and name no skill path", () => {
  const calls = stepsOf("ApiNode").filter(([, step]) => step.url.includes("/api/llm-bridge"));
  assert.deepEqual(calls.map(([id]) => id).sort(), Object.keys(MODEL_STEPS).sort());
  for (const [id, step] of calls) {
    assert.equal(step.url, "{{CINATRA_BASE_URL}}/api/llm-bridge");
    assert.equal(step.http_method, "POST");
    assert.equal(step.data.agent_id, "blog-wordpress-publish-agent");
    assert.deepEqual(step.data.cinatra_llm, cinatra.llm);
    // The bridge finds the skill from the agent id; a path here would bypass that.
    assert.equal(step.data.skill_source_path, undefined);
    assert.deepEqual([...step.metadata.cinatra.tools].sort(), [...MODEL_STEPS[id].tools].sort());
    assert.deepEqual(step.data.toolbox_ids, MODEL_STEPS[id].toolbox_ids);
  }
});

// Every other call goes to a tool of the application. The whole request is recorded.
const TOOL_CALLS = {
  "gather_review_target": {
    "tool": "artifacts_get",
    "input": {
      "artifactId": "{{ postArtifactId }}",
      "reviewTargets": "[{\"artifactId\": \"{{ postArtifactId }}\", \"representationRevisionId\": \"{{ postRepresentationRevisionId }}\"}]"
    },
    "agent_run_id": "{{ cinatra_run_id }}",
    "result_input_passthrough": true,
    "result_id_field": "ok"
  },
  "read_post_record": {
    "tool": "artifacts_get",
    "input": {
      "artifactId": "{{ postArtifactId }}"
    },
    "agent_run_id": "{{ cinatra_run_id }}"
  },
  "refuse_review_not_approved": {
    "tool": "run_refuse",
    "input": {
      "sentence": "The review of the post was not approved, so nothing is published."
    },
    "agent_run_id": "{{ cinatra_run_id }}"
  },
  "refuse_review_approved_other_artifact": {
    "tool": "run_refuse",
    "input": {
      "sentence": "The review approved an artifact other than the post under review, so nothing is published."
    },
    "agent_run_id": "{{ cinatra_run_id }}"
  },
  "refuse_post_under_review_missing": {
    "tool": "run_refuse",
    "input": {
      "sentence": "The post under review did not reach this step, so nothing is published; start the run again."
    },
    "agent_run_id": "{{ cinatra_run_id }}"
  },
  "refuse_post_record_missing": {
    "tool": "run_refuse",
    "input": {
      "sentence": "The post's record could not be read after the review, so nothing is published; start the run again."
    },
    "agent_run_id": "{{ cinatra_run_id }}"
  },
  "refuse_review_names_no_revision": {
    "tool": "run_refuse",
    "input": {
      "sentence": "The review's answer names no approved revision of the post, so nothing is published."
    },
    "agent_run_id": "{{ cinatra_run_id }}"
  },
  "read_post_text": {
    "tool": "artifact_content_read",
    "input": {
      "artifactId": "{{ artifactId }}",
      "representationRevisionId": "{{ representationRevisionId }}",
      "objectType": "@cinatra-ai/blog-post-artifact:post"
    },
    "agent_run_id": "{{ cinatra_run_id }}"
  },
  "refuse_draft_not_created": {
    "tool": "run_refuse",
    "input": {
      "sentence": "The post could not be created as a draft on the site, so nothing is published."
    },
    "agent_run_id": "{{ cinatra_run_id }}"
  },
  "refuse_draft_unconfirmed": {
    "tool": "run_refuse",
    "input": {
      "sentence": "The site did not confirm the new post as a draft (it reported the status {{ statusShown }} for post {{ idShown }}), so the post may already be visible on the site: check post {{ idShown }} there before you run this agent again."
    },
    "agent_run_id": "{{ cinatra_run_id }}"
  },
  "write_address": {
    "tool": "objects_update",
    "input": {
      "objectId": "{{ postArtifactId }}",
      "data": "{# pyagentspec-input-hint: {{ addressPatch }} {{ siteUrl }} {{ siteName }} #}{% if ('wordpressPublishedUrl' in addressPatch and addressPatch['wordpressPublishedUrl']) and ('wordpressPublishedExternalId' in addressPatch and addressPatch['wordpressPublishedExternalId']) and ('wordpressPublishedRevisionId' in addressPatch and addressPatch['wordpressPublishedRevisionId']) %}{\"wordpressPublishedUrl\": {{ addressPatch['wordpressPublishedUrl'] | tojson }}, \"wordpressPublishedExternalId\": {{ addressPatch['wordpressPublishedExternalId'] | tojson }}, \"wordpressPublishedRevisionId\": {{ addressPatch['wordpressPublishedRevisionId'] | tojson }}, \"wordpressPublishedSiteUrl\": {{ siteUrl | tojson }}, \"wordpressPublishedSiteName\": {{ siteName | tojson }}}{% else %}{}{% endif %}"
    },
    "agent_run_id": "{{ cinatra_run_id }}"
  }
};

test("the other calls are these requests to the application's own tools", () => {
  const calls = stepsOf("ApiNode").filter(([id]) => !Object.hasOwn(MODEL_STEPS, id));
  assert.deepEqual(Object.fromEntries(calls.map(([id, step]) => [id, step.data])), TOOL_CALLS);
  for (const [id, step] of calls) {
    assert.equal(step.url, "{{CINATRA_BASE_URL}}/api/agents/passthrough", id);
    assert.equal(step.http_method, "POST", id);
    assert.ok(!Object.hasOwn(step, "toolbox_ids"), id);
  }
});

test("each branching step knows these answers", () => {
  const answers = Object.fromEntries(stepsOf("BranchingNode").map(([id, step]) => [id, step.mapping]));
  assert.deepEqual(answers, {
    "review_answer_branch": {
      "approved": "approved",
      "not-approved": "not-approved",
      "other-artifact": "other-artifact",
      "no-artifact": "no-artifact",
      "no-record": "no-record"
    },
    "title_branch": { "": "missing" },
    "draft_branch": {
      "draft": "draft",
      "unconfirmed": "unconfirmed"
    }
  });
});

test("these steps publish, each with these rows on its card, and these say that they do not", () => {
  const saying = (value) => Object.entries(refs).filter(([, step]) => step.metadata?.cinatra?.publishes === value);
  const rows = Object.fromEntries(saying(true).map(([id, step]) => [id, step.metadata.cinatra.publishRows]));
  assert.deepEqual(rows, {
    "create_draft": [
      {
        "kind": "artifacts",
        "label": "Post",
        "input": "approvedPost"
      }
    ],
    "publish": [
      {
        "kind": "artifacts",
        "label": "Post",
        "input": "approvedPost"
      },
      {
        "label": "Draft id on the site",
        "input": "draftPostId"
      },
      {
        "label": "Draft address",
        "input": "draftAddress"
      },
      {
        "label": "If you do not publish",
        "input": "declineNote"
      }
    ]
  });
  assert.deepEqual(saying(false).map(([id]) => id).sort(), ["write_address", "write_post_html"]);
});

test("one step is the review of the artifact, and it waits for an approval", () => {
  const reviews = Object.entries(refs).filter(([, step]) => step.metadata?.cinatra?.artifactReview);
  assert.deepEqual(reviews.map(([id]) => id), ["review_post"]);
  const review = refs.review_post.metadata.cinatra;
  assert.deepEqual(review.artifactReview, { targetsInput: "reviewTargets" });
  assert.equal(review.requiresApproval, true);
});

test("the package ships no skill of its own", () => {
  assert.equal(existsSync(join(root, "skills")), false);
});

test("the start step asks for these inputs and declares the others as plumbing", () => {
  assert.equal(oas.start_node.$component_ref, "start");
  const { required, hidden } = refs.start.metadata.cinatra;
  // The run asks for these one after the other, so their order counts.
  assert.deepEqual(required, ["postArtifactId", "postRepresentationRevisionId", "instanceId"]);
  assert.deepEqual([...hidden].sort(), ["cinatra_run_id"]);
  assert.deepEqual([...required, ...hidden].sort(), refs.start.inputs.map((i) => i.title).sort());
  assert.deepEqual(oas.inputs.map((i) => i.title).sort(), refs.start.inputs.map((i) => i.title).sort());
});

test("the run ends on these values", () => {
  for (const outputs of [refs.end.outputs, oas.outputs]) {
    assert.deepEqual(titlesAndTypes(outputs), {
      postArtifactId: "string",
      postRepresentationRevisionId: "string",
      publishedUrl: "string",
      publishedExternalId: "string",
      approved: "boolean",
      addressWritten: "boolean",
      summary: "string",
    });
  }
});

// The whole description of the flow and the whole instruction text of each model step,
// recorded here. Any change of their words needs this copy changed in the same pull
// request. This proves no single rule and searches for nothing.
const TEXTS = {
  description: `Publishes the blog post ARTIFACT revision a person continued with to a connected WordPress site, and writes the site's address back onto that artifact. The flow takes an artifact reference (postArtifactId + postRepresentationRevisionId), never raw text and never a blog record: the review's projection step reads the artifact's record (artifacts_get) and a step reads the approved revision's words (artifact_content_read), both through the host's dependency-scoped artifact reads admitted by this package's declared @cinatra-ai/blog-post-artifact edge; the page's title is the post's own title, read from the artifact's record right behind the review, so a title changed while the review was open is the title that goes out (or, only when the post has none, a leading \`# \` heading of the pinned words; never a \`## \` section heading); before the words are read the run parks on a review of exactly that revision (an InputMessageNode marked metadata.cinatra.artifactReview.targetsInput), so the application's artifact review is decided earlier in the same run; the review's answer names the revision the person approved (that revision, or the successor a Regenerate made), and the read, the publish card and the publish take that revision from the answer, never the revision the run started with; the flow's own check behind the review (a template step, a jq extract step and a branch; the package ships no code) reads the answer first, and an answer that is not an approval of exactly one revision of the post under review fails the run there with one sentence that says why (the host's run_refuse); after a refused review exactly one read-only read of the post's record still happens (the record read right behind the review), and nothing else is read: no content read follows, no publish card opens, the write-back never runs and nothing reaches the site; after that read a model step writes the approved words as the page's HTML by the rules of the blog-post-html skill (this package's one declared dependency of kind skill), and the publish card shows the approved post as its item, not that HTML; two steps reach the site, each declared publishes: true, so the application holds the run in front of each until a person decides on its own publish card, and nothing reaches the site before the first decision: after Publish on the first card (the approved post) the create_draft step creates the post AS A DRAFT, with exactly that HTML as its body, the state the application's former WordPress publishing created a post in; making it public is the person's separate, explicit decision on the second card (the approved post, the draft's id and address): only after Publish there does the publish step set the draft's status to publish, and a decline leaves the post a draft; both steps use only the WordPress connector's own site catalogue (wordpress_site_tools_list + wordpress_site_tool_write); the flow's own check of the site's answer (a template, a jq extract and a branch) goes on to the second card only when the site reported the status draft and an id; a post the site did not confirm as a draft fails the run with a sentence that names its status and id and says it may already be visible, and no post at all fails it with the sentence that the post could not be created as a draft; neither opens a second card; the second card also says that Do not publish leaves the post a draft on the site and that a new run creates a second draft; a deterministic step behind the publish step merges the public address onto the artifact's data through objects_update. The publish returns a receipt, never a new artifact.`,
  write_post_html: `You turn the approved markdown of one blog post into the HTML of a WordPress page. Return a single JSON object {postHtml} — nothing else.

# Write the post's HTML

Your skill, blog-post-html, holds the rules for this conversion. Read its SKILL.md first and follow every rule in it exactly. It is the only tool you are offered: call nothing else.

## What you are given

- \`postText: string\` — the approved markdown of the post: the words of the revision the review approved, read by the deterministic step in front of you. A person approved these words.

## What you return

- \`postHtml: string\` — the HTML of \`postText\`, written by the skill's rules: the same words, in the same order, as plain HTML elements, with no title, no wrapper, no script, no style and no comment. An empty \`postText\` gives an empty \`postHtml\`.

You never change, add, remove or reorder a word of \`postText\`. You do not publish anything: the application shows the approved post on its publish card, and the step behind the card sends exactly your HTML to the site, as a draft, after the person chose Publish.
`,
  create_draft: `You are a blog-WordPress draft orchestrator. Follow the instructions below step-by-step. Return a single JSON object with {draftStatus, draftPostId, draftAddress, summary} — nothing else.

# Blog WordPress Publish Agent: create the draft

You create ONE blog post on a connected WordPress site AS A DRAFT, from the title and the HTML you are given. A draft is not public. Making it public is a separate decision of the person, on the application's second publish card, which opens only after you return; the step behind that card makes the draft public. You never make the post public yourself.

The application asks the person before this step runs: it holds the run in front of you on its own publish card, and you run only after the person chose Publish there. That decision is the decision to create the draft. Ask nothing of your own and never wait for a person.

## What you are given

- \`postTitle: string\` — THE POST'S TITLE, already chosen for you by the deterministic step in front of you: the post's own title, or a leading \`# \` heading of the pinned words when the post has none. Use it exactly as given. It may be empty.
- \`postHtml: string\` — THE BODY: the HTML of the words of the revision the review approved, already written for you by the model step in front of you (the step that follows the blog-post-html skill). It was written from the post the person approved. This is the ONLY body you send, and you send it unchanged.
- \`truncated: boolean\` — whether the read of the approved words came back cut short. See Step 0.
- \`instanceId: string\` — the connected WordPress site.
- \`approvedPost: array\` — the approved post and its approved revision, as a list of one: the item the card in front of you showed. It is there for the card only: put nothing of \`approvedPost\` into the call to the site. What you send is \`postTitle\` and \`postHtml\`.

You do NOT re-word, re-generate, summarise or extend \`postHtml\`, and you convert nothing yourself. The body you send is \`postHtml\`, byte for byte as you were given it.

## The post's title

The post's title is \`postTitle\`, exactly as given. The title comes from nowhere else: never take one from a section heading inside \`postHtml\`, never re-word it, and never make one up. An empty \`postTitle\` means there is no title the person saw, so you create nothing (see Step 0b). The body is \`postHtml\` as it is: you do not add the title to it or remove a line from it.

## Tool discipline

You may call exactly these 2 primitives, both on the WordPress connector:

- \`wordpress_site_tools_list({ instanceId })\` — the site's own catalogue of abilities, each with its input schema.
- \`wordpress_site_tool_write({ instanceId, toolName, args })\` — call one of them, with \`args\` matching the schema that listing gave you.

Call NOTHING else. You call \`wordpress_site_tool_write\` at most once. In particular: you never read or write an artifact yourself, and you never reach a blog record.

## Step-by-step recipe

### Step 0 — the approved words must be whole

When \`truncated\` is true the read came back cut short, so the HTML you hold is NOT the HTML of the whole approved revision. Create nothing and return the failure envelope of Step 3 with a \`summary\` naming the truncation.

### Step 0b — the post must have a title

When \`postTitle\` is empty, the post has no title. Create nothing and return the failure envelope of Step 3 with a \`summary\` saying the post has no title.

### Step 0c — there must be HTML to send

When \`postHtml\` is empty, there is no body to send. Create nothing and return the failure envelope of Step 3 with a \`summary\` saying the post has no HTML. Never write HTML of your own.

### Step 1 — find the site's ability that creates a post as a draft

\`\`\`
wordpress_site_tools_list({ instanceId: <instanceId> })
\`\`\`

Choose the ability that creates a post from a title and a body AND takes the post's status — its advertised input schema must carry the argument that sets the WordPress status, and that argument must accept \`draft\`. Match on the advertised input schema, never on a name you assumed. If the listing offers no such ability, return the failure envelope of Step 3 with a summary naming the site and what was missing.

### Step 2 — create the draft

\`\`\`
wordpress_site_tool_write({
  instanceId: <instanceId>,
  toolName: <the ability you chose>,
  args: <its advertised arguments, carrying postTitle as the title, postHtml unchanged as the body, and the status \`draft\`>,
})
\`\`\`

Always send the status \`draft\` explicitly, even when the schema says draft is its default. Never send \`publish\`, \`future\`, \`private\` or \`pending\`, and never a publish date.

On an agent run this call waits for the person's recorded decision before the site changes.

From the result read:

- the site's own id for the new post → \`draftPostId\` (as a string)
- the address the site returned for it → \`draftAddress\` (as the site returned it; the empty string when it returned none)

- the status the site returned for the new post → \`draftStatus\` (exactly as the site returned it; the empty string when it returned none)

You REPORT what the site returned; you do not judge it. The steps behind you check \`draftStatus\` and \`draftPostId\` themselves: the run goes on to the second card only when the site returned the status \`draft\` and an id. When the site created a post, report its id, address and status as returned, even when the status is not \`draft\`: the run then tells the person that the post may already be visible, names the status and the id, and goes no further. Never write \`draft\` for a status the site did not return.

If the call throws or the site created no post, return the failure envelope of Step 3 with a summary naming the failure.

### Step 3 — return

The created envelope, whenever the site created a post, with every value exactly as the site returned it:

\`\`\`json
{
  "draftStatus": "<the status the site returned for the new post, or empty>",
  "draftPostId": "<the site's id for the new post, or empty>",
  "draftAddress": "<the address the site returned, or empty>",
  "summary": "<one line a person can read, naming the post, its id and the status the site returned>"
}
\`\`\`

The failure envelope, when no post was created (Step 0, 0b or 0c, no ability, or a call that threw or created nothing), with a one-line \`summary\` that names the cause:

\`\`\`json
{
  "draftStatus": "",
  "draftPostId": "",
  "draftAddress": "",
  "summary": "<one-line explanation a person can read>"
}
\`\`\`

Only a reported status of exactly \`draft\` with a reported id lets the run go on to the second publish card; anything else ends the run, and nothing is made public by this agent.
`,
  publish: `You are a blog-WordPress-publish orchestrator. Follow the instructions below step-by-step. Return a single JSON object with {postArtifactId, postRepresentationRevisionId, publishedUrl, publishedExternalId, addressPatch, addressWritten, approved, summary} — nothing else.

# Blog WordPress Publish Agent

You make ONE draft public on a connected WordPress site and hand the site's address back so the deterministic step behind you can write it onto the post artifact.

The post is already on the site AS A DRAFT: the step in front of you created it, after the person chose Publish on the first publish card, from the title and HTML of the post that card showed. A draft is not public. Making it public is the person's own, separate decision: the application holds the run in front of you on its second publish card, and you run only after the person chose Publish there. Without that decision you never run and the post stays a draft. So the person has already approved making this draft public, and every envelope you return carries \`approved: true\`: a failure shows in \`publishedUrl\`, \`addressWritten\` and the \`summary\`, never in \`approved\`. Ask nothing of your own and never wait for a person.

## What you are given

- \`postArtifactId: string\` — the blog post artifact (\`@cinatra-ai/blog-post-artifact:post\`).
- \`postRepresentationRevisionId: string\` — THE REVISION THE REVIEW APPROVED, the revision the draft was created from. It is pinned; nothing later is published.
- \`postTitle: string\` — the post's title, as the draft carries it. It may be empty.
- \`draftPostId: string\` — THE DRAFT YOU MAKE PUBLIC: the site's own id for the draft the step in front of you created. The second card shows it in its own row.
- \`draftAddress: string\` — the address the site returned for that draft. The second card shows it in its own row. It may be empty.
- \`instanceId: string\` — the connected WordPress site.
- \`approvedPost: array\` — the approved post and its approved revision, as a list of one: the item the card in front of you showed. It is there for the card only: put nothing of \`approvedPost\` into the call to the site.
- \`declineNote: string\` — the line the second card shows about what Do not publish leaves on the site. It is for the person; you do nothing with it.

You do NOT send the title or the body again, and you change nothing in the draft but its status: the draft already holds the title and the HTML of the post the person approved on the first card.

## Tool discipline

You may call exactly these 2 primitives, both on the WordPress connector:

- \`wordpress_site_tools_list({ instanceId })\` — the site's own catalogue of abilities, each with its input schema.
- \`wordpress_site_tool_write({ instanceId, toolName, args })\` — call one of them, with \`args\` matching the schema that listing gave you.

Call NOTHING else. You call \`wordpress_site_tool_write\` at most once. In particular: you never read or write an artifact yourself (the steps around you do that through the host's own primitives), you never create a new post, and you never reach a blog record.

## Step-by-step recipe

### Step 0 — there must be a draft

When \`draftPostId\` is empty, there is no draft to make public. Change nothing and return the failure envelope of Step 4 (\`approved: true\`) with a \`summary\` saying no draft was created.

### Step 1 — find the site's ability that updates a post

\`\`\`
wordpress_site_tools_list({ instanceId: <instanceId> })
\`\`\`

Choose the ability that updates an EXISTING post by its id AND can make it PUBLICLY VISIBLE — its advertised input schema must carry the argument that names the post by its id and the argument that sets its status, and that argument must accept the status that publishes the post (a WordPress \`status\` of \`publish\`). Match on the advertised input schema, never on a name you assumed. An ability that creates a new post does NOT satisfy this step. If the listing offers no such ability, return the failure envelope of Step 4 (\`approved: true\`) with a summary naming the site and what was missing — the person did approve; the site offers no way to publish the draft. The post stays a draft.

### Step 2 — make the draft public

\`\`\`
wordpress_site_tool_write({
  instanceId: <instanceId>,
  toolName: <the ability you chose>,
  args: <exactly two arguments: the draft's id, draftPostId (in the type the schema advertises), and the status value that publishes the post publicly>,
})
\`\`\`

Send no other argument: no title, no body, no excerpt, no date.

On an agent run this call waits for the person's recorded decision before the site changes.

From the result read:

- the post's public address → \`publishedUrl\`
- the site's own id for that post → \`publishedExternalId\` (as the site returned it)

If the call throws, the site does not report success, or the site reports a state that is not public (a draft, pending or private state), return the failure envelope of Step 4 (\`approved: true\`) with a summary naming the failure — the person did approve; the site write is what failed. Only a post the site made publicly published carries an address worth writing back.

### Step 3 — build the write-back patch

The deterministic step behind you merges \`addressPatch\` onto the post artifact's own data through the host's write-back primitive. Build it with EXACTLY these three keys and no others:

\`\`\`json
{
  "wordpressPublishedUrl": "<publishedUrl>",
  "wordpressPublishedExternalId": "<publishedExternalId>",
  "wordpressPublishedRevisionId": "<postRepresentationRevisionId>"
}
\`\`\`

Never guess an address, and never put one in the patch that the site did not return. The patch's key space is CLOSED: those three keys and nothing else may ever appear in it. Never add a key of your own, and never a field of the artifact itself (\`title\`, \`mime\`, \`content\` or any other) — the step behind you merges the patch straight onto the artifact's own data, so a key you invent is written onto the artifact. The step behind you writes the patch only when all three values are non-empty; Step 4 says which envelope, and so which patch, you return.

### Step 4 — return

Choose the envelope by one rule, from what the site returned:

- Complete: all three members of the patch are non-empty strings (the site made the post publicly published and returned both its address and its own id, and you were given the revision id). Return the published envelope.
- Partial: the site made the post publicly published and returned its address or its own id, but not both. Return the partial envelope. The post is public, so the top-level \`publishedUrl\` and \`publishedExternalId\` carry the value the site returned, and the value it did not return is \`""\`; \`addressPatch\` is the empty patch; \`addressWritten\` is false; the \`summary\` names the value the site returned.
- Nothing: no publicly published post with an address or an id (no draft, no ability, a failed call, a post that is not publicly published, or a result with no address and no id). Return the failure envelope.

The empty patch is the same three keys, each the empty string \`""\`. The step behind you writes nothing for the empty patch, so \`addressWritten\` is true only for the published envelope. Only the failure envelope has both top-level receipt values empty, so a partial result never reads as a post that is not public.

The published envelope:

\`\`\`json
{
  "postArtifactId": "<postArtifactId>",
  "postRepresentationRevisionId": "<postRepresentationRevisionId>",
  "publishedUrl": "<publishedUrl>",
  "publishedExternalId": "<publishedExternalId>",
  "addressPatch": {
    "wordpressPublishedUrl": "<publishedUrl>",
    "wordpressPublishedExternalId": "<publishedExternalId>",
    "wordpressPublishedRevisionId": "<postRepresentationRevisionId>"
  },
  "addressWritten": true,
  "approved": true,
  "summary": "<one-line explanation a person can read>"
}
\`\`\`

The partial envelope (each top-level receipt value is what the site returned, or \`""\` when it returned none):

\`\`\`json
{
  "postArtifactId": "<postArtifactId>",
  "postRepresentationRevisionId": "<postRepresentationRevisionId>",
  "publishedUrl": "<publishedUrl if the site returned it, else empty>",
  "publishedExternalId": "<publishedExternalId if the site returned it, else empty>",
  "addressPatch": {
    "wordpressPublishedUrl": "",
    "wordpressPublishedExternalId": "",
    "wordpressPublishedRevisionId": ""
  },
  "addressWritten": false,
  "approved": true,
  "summary": "<one line naming the address or id the site returned, and the value it did not>"
}
\`\`\`

The failure envelope, with a one-line \`summary\` that names the cause (the post stays a draft on the site):

\`\`\`json
{
  "postArtifactId": "<postArtifactId>",
  "postRepresentationRevisionId": "<postRepresentationRevisionId>",
  "publishedUrl": "",
  "publishedExternalId": "",
  "addressPatch": {
    "wordpressPublishedUrl": "",
    "wordpressPublishedExternalId": "",
    "wordpressPublishedRevisionId": ""
  },
  "addressWritten": false,
  "approved": true,
  "summary": "<one-line explanation a person can read>"
}
\`\`\`
`,
};

test("the description and the model steps' instruction texts are the recorded texts, whitespace aside", () => {
  const oneSpace = (text) => text.replace(/\s+/g, " ");
  assert.equal(oneSpace(oas.description), oneSpace(TEXTS.description));
  for (const id of Object.keys(MODEL_STEPS)) {
    assert.equal(oneSpace(refs[id].data.system), oneSpace(TEXTS[id]), id);
  }
});

test("the steps run in this order and hand on these values", () => {
  assert.deepEqual(controlWires, [
    "create_draft > draft_check_wrap",
    "draft_branch.default > refuse_draft_not_created",
    "draft_branch.draft > publish",
    "draft_branch.unconfirmed > refuse_draft_unconfirmed",
    "draft_check > draft_branch",
    "draft_check_wrap > draft_check",
    "draft_not_created > end",
    "draft_unconfirmed > end",
    "gather_review_target > review_post",
    "post_record_missing > end",
    "post_title > title_branch",
    "post_title_wrap > post_title",
    "post_under_review_missing > end",
    "publish > published_site_wrap",
    "published_site > write_address",
    "published_site_wrap > published_site",
    "read_post_record > review_answer_wrap",
    "read_post_text > post_title_wrap",
    "refuse_draft_not_created > draft_not_created",
    "refuse_draft_unconfirmed > draft_unconfirmed",
    "refuse_post_record_missing > post_record_missing",
    "refuse_post_under_review_missing > post_under_review_missing",
    "refuse_review_approved_other_artifact > review_approved_other_artifact",
    "refuse_review_names_no_revision > review_names_no_revision",
    "refuse_review_not_approved > review_not_approved",
    "review_answer_branch.approved > read_post_text",
    "review_answer_branch.default > refuse_review_names_no_revision",
    "review_answer_branch.no-artifact > refuse_post_under_review_missing",
    "review_answer_branch.no-record > refuse_post_record_missing",
    "review_answer_branch.not-approved > refuse_review_not_approved",
    "review_answer_branch.other-artifact > refuse_review_approved_other_artifact",
    "review_answer_check > review_answer_branch",
    "review_answer_wrap > review_answer_check",
    "review_approved_other_artifact > end",
    "review_names_no_revision > end",
    "review_not_approved > end",
    "review_post > read_post_record",
    "start > gather_review_target",
    "title_branch.default > write_post_html",
    "title_branch.missing > refuse_draft_not_created",
    "write_address > end",
    "write_post_html > create_draft",
  ]);
  assert.deepEqual(dataWires, [
    "create_draft.draftAddress > publish.draftAddress",
    "create_draft.draftPostId > draft_check_wrap.draftPostId",
    "create_draft.draftPostId > publish.draftPostId",
    "create_draft.draftStatus > draft_check_wrap.draftStatus",
    "draft_check.declineNote > publish.declineNote",
    "draft_check.idShown > refuse_draft_unconfirmed.idShown",
    "draft_check.statusShown > refuse_draft_unconfirmed.statusShown",
    "draft_check.verdict > draft_branch.verdict",
    "draft_check_wrap.output > draft_check.text",
    "gather_review_target.reviewTargets > review_post.reviewTargets",
    "post_title.title > create_draft.postTitle",
    "post_title.title > publish.postTitle",
    "post_title.title > title_branch.title",
    "post_title_wrap.output > post_title.text",
    "publish.addressPatch > published_site_wrap.addressPatch",
    "publish.addressPatch > write_address.addressPatch",
    "publish.addressWritten > end.addressWritten",
    "publish.approved > end.approved",
    "publish.postArtifactId > end.postArtifactId",
    "publish.postRepresentationRevisionId > end.postRepresentationRevisionId",
    "publish.publishedExternalId > end.publishedExternalId",
    "publish.publishedUrl > end.publishedUrl",
    "publish.summary > end.summary",
    "published_site.siteName > write_address.siteName",
    "published_site.siteUrl > write_address.siteUrl",
    "published_site_wrap.output > published_site.text",
    "read_post_record.artifact > review_answer_wrap.postRecord",
    "read_post_text.artifactId > publish.postArtifactId",
    "read_post_text.artifactId > write_address.postArtifactId",
    "read_post_text.representationRevisionId > publish.postRepresentationRevisionId",
    "read_post_text.text > post_title_wrap.text",
    "read_post_text.text > write_post_html.postText",
    "read_post_text.truncated > create_draft.truncated",
    "review_answer_check.approvedPost > create_draft.approvedPost",
    "review_answer_check.approvedPost > publish.approvedPost",
    "review_answer_check.artifactId > read_post_text.artifactId",
    "review_answer_check.recordTitle > post_title_wrap.recordTitle",
    "review_answer_check.representationRevisionId > read_post_text.representationRevisionId",
    "review_answer_check.verdict > review_answer_branch.verdict",
    "review_answer_wrap.output > review_answer_check.text",
    "review_post.reviewDecision > review_answer_wrap.reviewDecision",
    "start.cinatra_run_id > gather_review_target.cinatra_run_id",
    "start.cinatra_run_id > read_post_record.cinatra_run_id",
    "start.cinatra_run_id > read_post_text.cinatra_run_id",
    "start.cinatra_run_id > refuse_draft_not_created.cinatra_run_id",
    "start.cinatra_run_id > refuse_draft_unconfirmed.cinatra_run_id",
    "start.cinatra_run_id > refuse_post_record_missing.cinatra_run_id",
    "start.cinatra_run_id > refuse_post_under_review_missing.cinatra_run_id",
    "start.cinatra_run_id > refuse_review_approved_other_artifact.cinatra_run_id",
    "start.cinatra_run_id > refuse_review_names_no_revision.cinatra_run_id",
    "start.cinatra_run_id > refuse_review_not_approved.cinatra_run_id",
    "start.cinatra_run_id > write_address.cinatra_run_id",
    "start.instanceId > create_draft.instanceId",
    "start.instanceId > publish.instanceId",
    "start.postArtifactId > gather_review_target.postArtifactId",
    "start.postArtifactId > read_post_record.postArtifactId",
    "start.postArtifactId > review_answer_wrap.postArtifactId",
    "start.postRepresentationRevisionId > gather_review_target.postRepresentationRevisionId",
    "write_post_html.postHtml > create_draft.postHtml",
  ]);
});
