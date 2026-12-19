# Blog WordPress Publish Agent

Publish a blog post to your WordPress site from the post itself, in the exact version you continued with, and get the page's address back on the post. The post is first created as a draft. It becomes public only when you decide so on a second card. Nothing reaches the site until you choose Publish on Cinatra's first publish card, so declining there leaves the site untouched.

To use this agent, connect a WordPress site to your Cinatra workspace via the marketplace. Then trigger the agent with three required inputs: `postArtifactId` (the blog post), `postRepresentationRevisionId` (the version you continued with) and `instanceId` (the connected site).

The run stops three times. First, Cinatra reviews that version. Then the first publish card asks whether the post is created on the site as a draft. After the draft exists, the second publish card asks whether the draft is made public. Only the version the review approved is published: your version, or the new one a Regenerate made and you approved. If the review approves no version, the run fails and says why, after one more read-only read of the post's record (a failed read ends the run with its own error). Nothing else is read, no card opens, nothing is published.

After Publish on the first card, the agent creates the post on the site as a draft. A draft is not public. The run goes on only when the site reports the new post with the status `draft` and an id. If no post is created, the run fails and says so. If the site reports the post with another status, or with no status, the run fails with a sentence that names the status and the post's id and says the post may already be visible on the site: check it there. In both cases no second card opens. The second card shows the title, the site's id for the draft, its address, and what Do not publish leaves behind. If you decline there, Cinatra stops the run at the card: the post stays a draft on the site, with the id and address the card shows, and you can still publish or delete it in WordPress. Running the agent again creates a second draft. After Publish on the second card, the agent makes the draft public and writes its address onto the post as `wordpressPublishedUrl`. It also writes the site's id for the page (`wordpressPublishedExternalId`) and the published version (`wordpressPublishedRevisionId`). It returns `publishedUrl`, `publishedExternalId` and `approved`, and creates no new document.

The page title is the post's own title, read from its record after the review (a title changed during the review is the one published), or, only when the post has none, a leading `# ` heading of the version (never a `## ` section heading). A `# ` heading in a post with a title stays in the body: the words go out unchanged. A skill turns the words into HTML; the first card shows title and HTML, the body sent. Without a title (a blank one counts as none), without HTML, or if the version comes back cut short, no draft is created. If you decline on the first card, the site is never reached. If the call that makes the draft public fails, the agent returns an empty `publishedUrl` with a one-line `summary`, writes nothing onto the post, and the post stays a draft.

Common failures: wrong `instanceId`, expired WordPress credentials (reconnect in marketplace settings), or a site that cannot create posts.

## Works with

- WordPress

## Capabilities

- Publish the exact version of a post you continued with
- Wait for your decision before anything is created on the site
- Create the post as a draft, and make it public only on your second decision
- Write the page's address back onto the post
- Return the address, the site's id for the page, and a one-line summary
