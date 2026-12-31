// THE SITE A POST WENT TO (cinatra-ai/cinatra#7136). Behind the publish step the
// flow reads the site from the address the site returned for the post, and from
// nothing else: a template step hands the patch over, a jq extract step reads
// it, and the write-back names the site beside the address.
//
// The cases run the extract step's own jq programs with the jq command line
// tool (the runtime runs the same programs through jq for Python).

import { execFileSync } from "node:child_process";

import { expect, test } from "vitest";

import { node } from "./__tests__/oas-contract.mjs";

const wrap = node("published_site_wrap");
const step = node("published_site");

/** What the two steps read from `address`, as the runtime runs them. */
function siteOf(address) {
  const text = JSON.stringify({ patch: { wordpressPublishedUrl: address } }).replace(/`/g, "\\u0060");
  return Object.fromEntries(
    Object.entries(step?.output_values ?? {}).map(([name, program]) => [
      name,
      JSON.parse(execFileSync("jq", ["-c", program], { input: text, encoding: "utf8" })),
    ]),
  );
}

const HOST = "blog.example.com";
// A login is put together here from its parts, because a written-out address
// with a login would read as a real one.
const login = (password = "made-up", at = "@") => ["editor", ":", password, at].join("");

const SITES = [
  ["a path", `https://${HOST}/2026/a-post/`, `https://${HOST}`, HOST],
  ["no path", `https://${HOST}`, `https://${HOST}`, HOST],
  ["a site under a path", `https://${HOST}/blog/a-post/`, `https://${HOST}`, HOST],
  ["a port", "http://localhost:8080/a-post/", "http://localhost:8080", "localhost"],
  ["a port and no path", `https://${HOST}:8443`, `https://${HOST}:8443`, HOST],
  ["a query", `https://${HOST}/?p=42`, `https://${HOST}`, HOST],
  ["a query and no slash", `https://${HOST}?p=42`, `https://${HOST}`, HOST],
  ["a fragment", `https://${HOST}#top`, `https://${HOST}`, HOST],
  ["another address in its query", `https://${HOST}/?to=https://other.example/x`, `https://${HOST}`, HOST],
  ["capitals", "https://Blog.Example.com/A", `https://${HOST}`, HOST],
  ["an international host", "https://b\u00fccher.example/a", "https://b\u00fccher.example", "b\u00fccher.example"],
  ["an encoded international host", "https://xn--bcher-kva.example/a", "https://xn--bcher-kva.example", "xn--bcher-kva.example"],
];

test.each(SITES)("an address with %s names its site", (_label, address, siteUrl, siteName) => {
  expect(siteOf(address)).toEqual({ siteUrl, siteName });
});

const NO_SITE = [
  ["a login", `https://${login()}${HOST}/a`],
  ["a login and a port", `https://${login()}${HOST}:8080/`],
  ["a user alone", `https://editor@${HOST}/a`],
  ["a login with a slash in it", `https://${login("12/b")}${HOST}/a`],
  ["a login with a question mark in it", `https://${login("12?b")}${HOST}/a`],
  ["a login with a hash in it", `https://${login("12#b")}${HOST}/a`],
  ["a login with a backslash in it", `https://${login("12\\b")}${HOST}/a`],
  ["a login with two at-signs", `https://${login()}@${HOST}/a`],
  ["a login with an encoded at-sign", `https://${login("12/b", "%40")}${HOST}/a`],
  ["a login with a twice encoded at-sign", `https://${login("12/b", "%2540")}${HOST}/a`],
  ["a login with a wide at-sign", `https://${login("12/b", "\uff20")}${HOST}/a`],
  ["a login with an encoded wide at-sign", `https://${login("12/b", "%EF%BC%A0")}${HOST}/a`],
  ["a login with an encoded small at-sign", `https://${login("12/b", "%ef%b9%ab")}${HOST}/a`],
  ["a login with a twice encoded wide at-sign", `https://${login("12/b", "%25EF%25BC%25A0")}${HOST}/a`],
  ["a login in its path", `https://${HOST}/${login()}x`],
  ["no scheme", `${HOST}/a`],
  ["another scheme", `ftp://${HOST}/a`],
  ["no host", "https:///a"],
  ["a port and no host", "https://:80/a"],
  ["a port that is no number", `https://${HOST}:x/a`],
  ["two ports", `https://${HOST}:1:2/a`],
  ["a blank in its host", "https://blog example.com/a"],
  ["a backslash behind its host", `https://${HOST}\\a`],
  ["a quote behind its host", `https://${HOST}"}/a`],
];

test.each([...NO_SITE, ["no address in it", "not an address"], ["nothing in it", ""]])(
  "an address with %s names no site",
  (_label, address) => {
    expect(siteOf(address)).toEqual({ siteUrl: "", siteName: "" });
  },
);

test("a patch that holds no text as its address names no site", () => {
  for (const address of [undefined, null, 42, {}, []]) expect(siteOf(address)).toEqual({ siteUrl: "", siteName: "" });
});

test("the site is read from the published address only, and a reading that fails leaves it empty", () => {
  expect(wrap?.inputs.map((input) => input.title)).toEqual(["addressPatch"]);
  expect(wrap.template).toBe("{\"patch\": {{ addressPatch | tojson | replace('`', '\\\\u0060') }}}");
  expect(step.outputs.map((output) => [output.title, output.default])).toEqual([["siteUrl", ""], ["siteName", ""]]);
  expect(Object.values(step.output_values).join(" ").match(/wordpressPublished\w+/g)).toEqual(["wordpressPublishedUrl", "wordpressPublishedUrl"]);
});
