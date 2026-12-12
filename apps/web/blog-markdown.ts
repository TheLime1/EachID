import {
  articlePath,
  blogTitle,
  blogDescription,
  site,
  posts,
  disclosure,
  findPost,
  type Post,
} from "./blog-posts.ts";

export function blogMarkdown() {
  return (
    [
      "# " + blogTitle,
      blogDescription,
      ...posts.map(
        (post) =>
          "## [" +
          post.title +
          "](" +
          site +
          articlePath(post) +
          ")\n\n" +
          post.summary,
      ),
    ].join("\n\n") + "\n"
  );
}

export function articleMarkdown(post: Post) {
  const link = ([label, href]: [string, string]) =>
    "- [" + label + "](" + new URL(href, site).href + ")";
  const parts = [
    "# " + post.title,
    "EachID team · " +
      post.date +
      " · [Original article](" +
      site +
      articlePath(post) +
      ")",
    post.summary,
  ];
  for (const { heading, paragraphs, table } of post.sections) {
    parts.push("## " + heading, ...paragraphs);
    if (table) {
      const rows = table.map((row) => "| " + row.join(" | ") + " |");
      rows.splice(1, 0, "| --- | --- | --- |");
      parts.push(rows.join("\n"));
    }
  }
  parts.push("## Sources");
  if (post.category === "Comparison") parts.push(disclosure);
  parts.push(
    post.sources.map(link).join("\n"),
    "## Related articles",
    post.related
      .map((slug) => {
        const related = findPost(slug)!;
        return link([related.title, articlePath(related)]);
      })
      .join("\n"),
  );
  return parts.join("\n\n") + "\n";
}
