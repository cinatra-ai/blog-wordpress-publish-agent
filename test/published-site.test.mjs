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
function siteOf(address, patch = {}, beside = {}) {
  const text = JSON.stringify({ ...beside, patch: { ...patch, wordpressPublishedUrl: address } }).replace(/`/g, "\\u0060");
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
  ["encoded letters in its path", `https://${HOST}/%E3%81%82%e3%81%84/`, `https://${HOST}`, HOST],
  ["a host of one label", "http://intranet/a", "http://intranet", "intranet"],
  ["an IPv4 address", "http://127.0.0.1/a", "http://127.0.0.1", "127.0.0.1"],
  ["digits, a hyphen and an underscore in its host", "https://my_blog-2.example/a", "https://my_blog-2.example", "my_blog-2.example"],
  ["the smallest port", `https://${HOST}:1/a`, `https://${HOST}:1`, HOST],
  ["the largest port", `https://${HOST}:65535/a`, `https://${HOST}:65535`, HOST],
  ["an empty port", `https://${HOST}:/a`, `https://${HOST}`, HOST],
  ["an empty port and no path", `https://${HOST}:`, `https://${HOST}`, HOST],
  ["an international host in punycode", "https://xn--bcher-kva.example/a", "https://xn--bcher-kva.example", "xn--bcher-kva.example"],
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
  ["a login with an at-sign whose digits are encoded", `https://${login("12/b", "%25%34%30")}${HOST}/a`],
  ["a login with an at-sign behind a broken escape", `https://${login("12/b", "%%34%30")}${HOST}/a`],
  ["a login with an at-sign in a broken escape", `https://${login("12/b", "%4%30")}${HOST}/a`],
  ["an encoded percent sign in its path", `https://${HOST}/100%25/`],
  ["a percent sign that starts no escape", `https://${HOST}/100%/`],
  ["a login in its path", `https://${HOST}/${login()}x`],
  ["no scheme", `${HOST}/a`],
  ["another scheme", `ftp://${HOST}/a`],
  ["no host", "https:///a"],
  ["a port and no host", "https://:80/a"],
  ["a port that is no number", `https://${HOST}:x/a`],
  ["two ports", `https://${HOST}:1:2/a`],
  ["the port 0", `https://${HOST}:0/a`],
  ["a port above 65535", `https://${HOST}:65536/a`],
  ["a port of six digits", `https://${HOST}:100000/a`],
  ["a port with a leading zero", `https://${HOST}:080/a`],
  ["a signed port", `https://${HOST}:+80/a`],
  ["an international host that is not in punycode", "https://b\u00fccher.example/a"],
  ["a middle dot in its host", "https://col\u00b7legi.example/a"],
  ["a joiner in its host", "https://a\u200cb.example/a"],
  ["wide letters in its host", "https://\uff42log.example/a"],
  ["an IPv6 address", "https://[::1]/a"],
  ["a percent sign in its host", "https://blog%2eexample.com/a"],
  ["an empty label in its host", "https://blog..example.com/a"],
  ["a dot in front of its host", "https://.example.com/a"],
  ["a dot behind its host", `https://${HOST}./a`],
  ["dots alone as its host", "https://../a"],
  ["a tab in its host", "https://blog\texample.com/a"],
  ["a line break in its host", "https://blog\nexample.com/a"],
  ["a line break behind its host", `https://${HOST}\n`],
  ["a null character in its host", "https://blog\0example.com/a"],
  ["a wide blank in its host", "https://blog\u3000example.com/a"],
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

// Values that name another site, under every name a reading could take them from.
const OTHER = "https://other.example";
const COMPETING = Object.fromEntries(
  ["siteUrl", "siteName", "url", "host", "publishedUrl", "draftAddress", "wordpressPublishedSiteUrl", "wordpressPublishedSiteName", "wordpressPublishedExternalId", "wordpressPublishedRevisionId"]
    .map((name) => [name, OTHER]),
);

test("the published address wins over every other value that names a site", () => {
  const beside = { ...COMPETING, wordpressPublishedUrl: OTHER };
  expect(siteOf(`https://${HOST}/a`, COMPETING, beside)).toEqual({ siteUrl: `https://${HOST}`, siteName: HOST });
  for (const address of [undefined, null, 42, "", "not an address", `https://${login()}${HOST}/a`]) {
    expect(siteOf(address, COMPETING, beside), "no other value stands in for an address that names no site").toEqual({ siteUrl: "", siteName: "" });
  }
});

test("the site is read from the published address only, and a reading that fails leaves it empty", () => {
  expect(wrap?.inputs.map((input) => input.title)).toEqual(["addressPatch"]);
  expect(wrap.template).toBe("{\"patch\": {{ addressPatch | tojson | replace('`', '\\\\u0060') }}}");
  expect(step.outputs.map((output) => [output.title, output.default])).toEqual([["siteUrl", ""], ["siteName", ""]]);
  for (const program of Object.values(step.output_values)) {
    expect(program.startsWith('def site: [.patch | if type == "object" then .wordpressPublishedUrl else null end | select(type == "string") | '), "each program takes one value from the text").toBe(true);
    expect(program.match(/\.patch|wordpressPublished\w*/g)).toEqual([".patch", "wordpressPublishedUrl"]);
  }
});
