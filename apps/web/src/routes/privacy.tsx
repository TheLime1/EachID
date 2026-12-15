import { createFileRoute } from "@tanstack/react-router";
import { PolicyPage, policyHead } from "../components/policy";

export const Route = createFileRoute("/privacy")({
  head: () => policyHead("privacy"),
  component: () => <PolicyPage page="privacy"/>,
});
