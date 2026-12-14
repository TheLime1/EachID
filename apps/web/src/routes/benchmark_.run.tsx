import { createFileRoute, useHydrated } from "@tanstack/react-router";
import { Exercise } from "../components/exercise";
import { Brand } from "../components/brand";
import css from "../browser.css?url";
export const Route = createFileRoute("/benchmark_/run")({
  head: () => ({
    meta: [
      { title: "Login exercise · EachID" },
      { name: "robots", content: "noindex,nofollow,noarchive" },
      { name: "referrer", content: "no-referrer" },
    ],
    links: [{ rel: "stylesheet", href: css }],
  }),
  component: LegacyExercise,
});

// Existing exercise links remain usable until their grants expire.
function LegacyExercise() {
  const hydrated = useHydrated();
  if (!hydrated) return null;
  const id = new URLSearchParams(location.search).get("id") ?? "";
  return (
    <main className="bm-exercise">
      <Brand />
      <section className="bm-card">
        <Exercise id={id} />
      </section>
    </main>
  );
}
