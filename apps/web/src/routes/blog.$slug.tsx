import { createFileRoute, notFound } from "@tanstack/react-router";
import { ArrowUpRight, ChevronRight, FileText } from "lucide-react";
import { articlePath, disclosure, findPost, site } from "../../blog-posts";
import { publicHead, publisher, structuredData } from "../seo";
import { withIntegrationMarks } from "../components/integration-name";

export const Route = createFileRoute("/blog/$slug")({
  loader: ({ params }) => {
    const post = findPost(params.slug);
    if (!post) throw notFound();
    return post.slug;
  },
  head: ({ params }) => {
    const post = findPost(params.slug);
    if (!post) return { meta: [{ name: "robots", content: "noindex" }] };
    const path = articlePath(post);
    const url = site + path;
    return {
      ...publicHead(
        path,
        post.title + " · EachID",
        post.summary,
        path + ".md",
        post,
      ),
      scripts: [
        structuredData({
          "@type": "BlogPosting",
          headline: post.title,
          description: post.summary,
          image: site + "/images/blog/" + post.slug + ".jpg",
          datePublished: post.date + "T00:00:00Z",
          url,
          mainEntityOfPage: url,
          articleSection: post.category,
          inLanguage: "en",
          author: publisher,
          publisher,
        }),
        structuredData({
          "@type": "BreadcrumbList",
          itemListElement: [
            {
              "@type": "ListItem",
              position: 1,
              name: "EachID",
              item: site + "/",
            },
            {
              "@type": "ListItem",
              position: 2,
              name: "Blog",
              item: site + "/blog",
            },
            { "@type": "ListItem", position: 3, name: post.title, item: url },
          ],
        }),
      ],
    };
  },
  component: Article,
});

function Article() {
  const post = findPost(Route.useLoaderData())!;
  return (
    <article className="article">
      <nav aria-label="Breadcrumb">
        <a href="/">EachID</a>
        <ChevronRight size={14} aria-hidden />
        <a href="/blog">Blog</a>
        <ChevronRight size={14} aria-hidden />
        <span>{post.category}</span>
      </nav>
      <h1>{withIntegrationMarks(post.title)}</h1>
      <p className="standfirst">{withIntegrationMarks(post.summary)}</p>
      <div className="byline">
        <span>EachID team</span>
        <time dateTime={post.date}>
          {new Date(post.date).toLocaleDateString("en-US", {
            dateStyle: "long",
            timeZone: "UTC",
          })}
        </time>
        <a href={articlePath(post) + ".md"}>
          <FileText size={16} aria-hidden /> Markdown
        </a>
      </div>
      <img
        className="article-cover"
        width="1200"
        height="630"
        src={"/images/blog/" + post.slug + ".jpg"}
        srcSet={
          "/images/blog/" +
          post.slug +
          ".webp 640w, /images/blog/" +
          post.slug +
          ".jpg 1200w"
        }
        sizes="(max-width: 1120px) 91vw, 1024px"
        alt=""
        fetchPriority="high"
      />
      <div className="article-layout">
        <aside>
          <nav aria-label="On this page">
            <strong>On this page</strong>
            {post.sections.map(({ heading }, i) => (
              <a href={"#section-" + (i + 1)} key={heading}>
                {heading}
              </a>
            ))}
            <a href="#sources">Sources</a>
          </nav>
        </aside>
        <div className="prose">
          {post.sections.map(({ heading, paragraphs, table }, i) => (
            <section key={heading} id={"section-" + (i + 1)}>
              <h2>{heading}</h2>
              {paragraphs.map((p) => (
                <p key={p}>{withIntegrationMarks(p)}</p>
              ))}
              {table && (
                <div
                  className="table-wrap"
                  tabIndex={0}
                  role="region"
                  aria-label={heading}
                >
                  <table>
                    <thead>
                      <tr>
                        {table[0].map((col) => (
                          <th key={col} scope="col">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {table.slice(1).map(([label, ...cells]) => (
                        <tr key={label}>
                          <th scope="row">{label}</th>
                          {cells.map((cell) => (
                            <td key={cell}>{withIntegrationMarks(cell)}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ))}
          <section id="sources">
            <h2>Sources</h2>
            {post.category === "Comparison" && <p>{disclosure}</p>}
            {post.sources.map(([name, url]) => (
              <a key={url} href={url}>
                <span>{withIntegrationMarks(name)}</span> <ArrowUpRight size={16} aria-hidden />
              </a>
            ))}
          </section>
          <section className="related">
            <h2>Keep reading</h2>
            {post.related.map((slug) => {
              const other = findPost(slug)!;
              return (
                <a key={slug} href={articlePath(other)}>
                  <span>{withIntegrationMarks(other.title)}</span>
                  <ArrowUpRight size={20} aria-hidden />
                </a>
              );
            })}
          </section>
        </div>
      </div>
    </article>
  );
}
