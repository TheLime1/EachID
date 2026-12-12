import { inboxColors, type InboxColor } from "@eachid/contracts";
import { Check, ChevronDown } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import type { Identity } from "./workspace-overview";

export function ColorDot({ color }: { color: InboxColor }) {
  return <span aria-hidden className="color-dot" data-color={color} />;
}

export function AgentTag({ agent }: { agent: Identity }) {
  const color = agent.color ?? "lime";
  return (
    <span
      className="agent-tag"
      data-color={color}
      title={agent.name + " · " + agent.email + " · " + color}
    >
      <ColorDot color={color} />
      <span>{agent.name}</span>
    </span>
  );
}

export function ColorPicker() {
  return (
    <fieldset className="tag-picker">
      <legend>Tag color</legend>
      <div>
        {inboxColors.map((color) => (
          <label key={color} data-color={color} title={color}>
            <input
              type="radio"
              name="color"
              value={color}
              defaultChecked={color === "lime"}
              aria-label={color}
            />
            <Check size={15} strokeWidth={3} aria-hidden />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ColorMenu({
  onSelect,
  agent,
}: {
  onSelect: (color: InboxColor) => void;
  agent: Identity;
}) {
  const value = agent.color ?? "lime";
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        className="secondary color-trigger"
        aria-label={"Change color for " + agent.name}
      >
        <ColorDot color={value} />
        <span>{value}</span>
        <ChevronDown size={14} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        align="end"
        sideOffset={6}
        collisionPadding={12}
        className="color-menu"
      >
        {inboxColors.map((color) => (
          <DropdownMenu.Item key={color} onSelect={() => onSelect(color)}>
            <ColorDot color={color} />
            {color}
            {value === color && <Check size={14} />}
          </DropdownMenu.Item>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );
}
