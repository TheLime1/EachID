const origin = "https://eachid.dev";
export const publisher = {
  "@type": "Organization",
  name: "EachID",
  url: origin + "/",
  logo: origin + "/images/eachid-logo.svg",
};

export const structuredData = (schema: Record<string, unknown>) => ({
  type: "application/ld+json",
  children: JSON.stringify({
    "@context": "https://schema.org",
    ...schema,
  }).replaceAll("<", "\\u003c"),
});

export function publicHead(
  path: string,
  title: string,
  description: string | { search: string; social: string },
  md: string,
  article?: { slug: string; date: string },
) {
  const canonical = origin + path;
  const { search, social } = typeof description === "string"
    ? { search: description, social: description }
    : description;
  const image = origin + "/images/blog/" + (article?.slug ?? "eachid") + ".jpg";
  return {
    links: [
      { rel: "canonical", href: canonical },
      { rel: "alternate", type: "text/markdown", href: md },
      {
        rel: "alternate",
        type: "application/rss+xml",
        title: "EachID Blog",
        href: "/rss.xml",
      },
    ],
    meta: [
      { title },
      { name: "description", content: search },
      { name: "robots", content: "max-image-preview:large" },
      { property: "og:site_name", content: "EachID" },
      { property: "og:type", content: article ? "article" : "website" },
      { property: "og:url", content: canonical },
      { property: "og:title", content: title },
      { property: "og:description", content: social },
      { property: "og:image", content: image },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      {
        property: "og:image:alt",
        content: article
          ? "Lime wire sculpture on black"
          : "EachID fingerprint surrounded by lime lines",
      },
      { name: "twitter:card", content: "summary_large_image" },
      ...(article
        ? [
            {
              property: "article:published_time",
              content: article.date + "T00:00:00Z",
            },
          ]
        : []),
    ],
  };
}
