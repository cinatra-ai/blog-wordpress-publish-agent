# Blog WordPress Publish Agent

Publish a blog post to your WordPress site from the post itself, in the exact version you continued with, and get the page's address back on the post. The post is first created as a draft. It becomes public only when you decide so on a second card.

To use this agent, connect a WordPress site to your Cinatra workspace via the marketplace. Then start it with three required inputs: `postArtifactId` (the blog post), `postRepresentationRevisionId` (the version you continued with) and `instanceId` (the connected site).

The run stops three times. First, Cinatra reviews that version. Then the first publish card asks whether the post is created on the site as a draft. After the draft exists, the second card asks whether it is made public. Only the version the review approved is published: yours, or the new one a Regenerate made and you approved. If the review approves no version, the run fails and says why.

The page title is the post's own title, or, only when the post has none, a leading `# ` heading of the version. A skill turns the words into HTML. Both cards show the post you approved. The run goes on only when the site reports the new post as a `draft` with an id; otherwise it fails and names the status and id. If you decline on the second card, the post stays a draft that you can still publish or delete in WordPress. Running the agent again creates a second draft.

After Publish on the second card, the agent makes the draft public and writes its address onto the post as `wordpressPublishedUrl`, with the site's id (`wordpressPublishedExternalId`) and the published version (`wordpressPublishedRevisionId`). It adds the site's address (`wordpressPublishedSiteUrl`) and host (`wordpressPublishedSiteName`) if the address gives them. It returns `publishedUrl`, `publishedExternalId` and `approved`, and creates no new document. If making the draft public fails, `publishedUrl` is empty with a one-line `summary`, nothing is written onto the post, and the post stays a draft.

Common failures: wrong `instanceId`, expired WordPress credentials, or a site that cannot create posts.

## Works with

- WordPress

## Capabilities

- Publish the exact version of a post you continued with
- Wait for your decision before anything is created on the site
- Create the post as a draft, and make it public only on your second decision
- Write the page's address back onto the post
- Return the address, the site's id for the page, and a one-line summary
