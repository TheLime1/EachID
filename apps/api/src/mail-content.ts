import sanitize from "sanitize-html";

// Preserve typography, spacing and tables without loading remote content.
const color = /^(?:#[\da-f]{3,8}|[a-z]{3,18}|rgba?\([\d., %]{5,30}\))$/i;
const spacing = /^(?:\d{1,2}(?:px|em|%)?|auto)(?: +(?:\d{1,2}(?:px|em|%)?|auto)){0,3}$/;
const dimension = /^\d{1,3}(?:px|%)$/;
const border = /^(?:none|[0-5]px (?:solid|dashed|dotted) #[a-f0-9]{3,8})$/i;

export function safeMailHtml(input?: string) {
  if (!input) return;
  try {
    const result = sanitize(input, {
      allowedTags: [
        "a", "b", "strong", "i", "em", "s", "u", "br", "hr", "wbr", "small", "sup", "sub",
        "div", "span", "p", "pre", "code", "blockquote", "center", "article", "section",
        "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6",
        "table", "caption", "thead", "tbody", "tfoot", "th", "tr", "td",
      ],
      nonTextTags: ["head", "script", "style", "textarea", "option", "iframe", "object", "svg", "math", "template"],
      allowedAttributes: {
        "*": ["dir", "align", "style"],
        a: ["href", "target", "rel"],
        td: ["colspan", "rowspan"], th: ["colspan", "rowspan"],
      },
      allowedStyles: {
        "*": {
          color: [color], "background-color": [color], background: [color],
          "font-weight": [/^(?:bold|normal|[1-9]00)$/], "font-style": [/^(normal|italic)$/],
          "font-size": [/^(?:[1-5]\d|[89])px$/], "text-align": [/^(left|right|center|justify)$/],
          "text-decoration": [/^(?:none|underline|line-through)$/],
          "line-height": [/^(?:[1-3](?:\.\d{1,2})?|[1-5]\dpx)$/],
          "border-radius": [spacing], border: [border], "border-bottom": [border], "border-top": [border],
          display: [/^(?:inline-block|inline|block|none)$/],
          padding: [spacing], "padding-top": [spacing], "padding-bottom": [spacing],
          "padding-left": [spacing], "padding-right": [spacing],
          margin: [spacing], "margin-top": [spacing], "margin-bottom": [spacing],
          width: [dimension], "max-width": [dimension],
        },
      },
      nestingLimit: 80,
      allowProtocolRelative: false,
      allowedSchemes: ["https", "http"],
      transformTags: {
        a: (tagName, attrs): sanitize.Tag => {
          const { href, style } = attrs;
          if (href && /^https?:\/\//i.test(href) && URL.canParse(href)) {
            const url = new URL(href);
            if (!url.username && !url.password) {
              return { tagName, attribs: { style: style || "", href: url.href, target: "_blank", rel: "noopener noreferrer" } };
            }
          }
          return { tagName: "span", attribs: { style: style || "" } };
        },
      },
    }).trim();
    if (result.length <= 1024 * 1024 && result.replace(/<[^>]*>/g, "").trim()) return result;
  } catch {
    // A malformed alternative must never prevent delivery of the text body.
  }
}
