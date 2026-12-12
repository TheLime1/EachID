import { createFileRoute } from "@tanstack/react-router";
import { ArrowUpRight, Rss } from "lucide-react";
import { useState } from "react";
import { withIntegrationMarks } from "../components/integration-name";
import {
  articlePath,
  site,
  posts,
  blogTitle,
  blogDescription,
  type Post,
} from "../../blog-posts";
import { publicHead, structuredData, publisher } from "../seo";

export const Route = createFileRoute("/blog/")({
  head: () => ({
    ...publicHead(
      "/blog",
      blogTitle + " · EachID Blog",
      blogDescription,
      "/blog.md",
    ),
    scripts: [
      structuredData({
        "@type": "Blog",
        name: "EachID Blog",
        description: blogDescription,
        publisher,
        url: site + "/blog",
        blogPost: posts.map((post) => ({
          "@type": "BlogPosting",
          headline: post.title,
          url: site + articlePath(post),
          datePublished: post.date,
          author: publisher,
        })),
      }),
    ],
  }),
  component: Blog,
});

function Story({ post, featured }: { post: Post; featured: boolean }) {
  return (
    <a
      className={featured ? "story featured" : "story"}
      href={articlePath(post)}
    >
      <div className="art">
        <img
          src={"/images/blog/" + post.slug + ".webp"}
          width="640"
          height="336"
          alt=""
          loading={featured ? "eager" : "lazy"}
          fetchPriority={featured ? "high" : "auto"}
        />
      </div>
      <div className="story-copy">
        <div className="story-meta">
          <span>
            {featured && "Featured / "}
            {post.category}
          </span>
          <time dateTime={post.date}>
            {new Date(post.date).toLocaleDateString("en-US", {
              dateStyle: "medium",
              timeZone: "UTC",
            })}
          </time>
        </div>
        <h2>
          {withIntegrationMarks(post.title)} <ArrowUpRight aria-hidden />
        </h2>
        <p>{withIntegrationMarks(post.summary)}</p>
      </div>
    </a>
  );
}
const filters = ["All posts", "Comparisons", "Guides"] as const;
function Blog() {
  const [filter, setFilter] = useState<(typeof filters)[number]>("All posts");
  return (
    <>
      <div className="journal-title">
        <h1>
          EachID Blog<span>.</span>
        </h1>
        <a href="/rss.xml">
          <Rss size={16} aria-hidden /> RSS feed
        </a>
      </div>
      <p className="journal-intro">
        Guides and comparisons for teams building AI agents with their own email
        addresses.
      </p>
      <div
        className="journal-filters"
        role="group"
        aria-label="Filter articles"
      >
        {filters.map((label) => (
          <button
            type="button"
            key={label}
            aria-pressed={filter === label}
            onClick={() => setFilter(label)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="stories">
        {posts
          .filter(
            (post) => filter === "All posts" || filter === post.category + "s",
          )
          .map((post) => (
            <Story
              key={post.slug}
              post={post}
              featured={filter === "All posts" && post === posts[0]}
            />
          ))}
      </div>
    </>
  );
}
