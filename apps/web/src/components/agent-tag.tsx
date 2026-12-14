import {
  inboxIcons,
  type InboxIcon,
  inboxColors,
  type InboxColor,
} from "@eachid/contracts";
import {
  Check,
  ChevronDown,
  Bot,
  Inbox,
  Gamepad2,
  Trash2,
  Globe,
  CodeXml,
  Terminal,
  Briefcase,
  BookOpen,
  Microscope,
  ShoppingBag,
  CreditCard,
  Wallet,
  ChartNoAxesCombined,
  Music,
  Film,
  Camera,
  Palette,
  Plane,
  House,
  Heart,
  Shield,
  KeyRound,
  Cloud,
  MessagesSquare,
  Rocket,
  FlaskConical,
  Star,
  Newspaper,
  CalendarDays,
  type LucideIcon,
} from "lucide-react";
import { DropdownMenu, Popover } from "radix-ui";
import type { Identity } from "./workspace-overview";

const symbols: Record<InboxIcon, LucideIcon> = {
  bot: Bot,
  inbox: Inbox,
  gamepad: Gamepad2,
  trash: Trash2,
  globe: Globe,
  code: CodeXml,
  terminal: Terminal,
  briefcase: Briefcase,
  book: BookOpen,
  research: Microscope,
  shopping: ShoppingBag,
  card: CreditCard,
  wallet: Wallet,
  chart: ChartNoAxesCombined,
  music: Music,
  film: Film,
  camera: Camera,
  palette: Palette,
  travel: Plane,
  home: House,
  heart: Heart,
  shield: Shield,
  key: KeyRound,
  cloud: Cloud,
  messages: MessagesSquare,
  rocket: Rocket,
  flask: FlaskConical,
  star: Star,
  news: Newspaper,
  calendar: CalendarDays,
};
export function AgentIcon({
  agent,
}: {
  agent: Pick<Identity, "icon" | "color">;
}) {
  const Icon = symbols[agent.icon ?? "bot"] ?? Bot;
  return (
    <Icon
      data-color={agent.color ?? "lime"}
      className="agent-symbol"
      size={16}
      aria-hidden
    />
  );
}
export function IconPicker({
  icon,
  onSelect,
  label,
}: {
  icon: InboxIcon;
  onSelect: (icon: InboxIcon) => void;
  label: string;
}) {
  const Icon = symbols[icon] ?? Bot;
  return (
    <Popover.Root>
      <Popover.Trigger
        type="button"
        className="secondary glyph-trigger"
        aria-label={label}
        title={label}
      >
        <Icon size={17} />
        <ChevronDown size={13} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="picker-popup symbol-grid"
          aria-label="Choose an icon"
          sideOffset={6}
          collisionPadding={12}
        >
          {inboxIcons.map((key) => {
            const Symbol = symbols[key];
            return (
              <Popover.Close
                key={key}
                type="button"
                title={key}
                aria-label={key}
                aria-pressed={key === icon}
                onClick={() => onSelect(key)}
              >
                <Symbol size={18} />
              </Popover.Close>
            );
          })}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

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
      <AgentIcon agent={agent} />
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
