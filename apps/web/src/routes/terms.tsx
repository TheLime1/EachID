import { createFileRoute } from "@tanstack/react-router";
import { PolicyPage, policyHead } from "../components/policy";

export const Route = createFileRoute("/terms")({
  head: () => policyHead("terms"),
  component: () => <PolicyPage page="terms"/>,
});
