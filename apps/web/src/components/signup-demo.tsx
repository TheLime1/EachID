import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  CircleCheck,
  Inbox,
  KeyRound,
  MailCheck,
  Pause,
  Play,
  RotateCcw,
} from "lucide-react";
import { DropdownMenu } from "radix-ui";

const gpt = "GPT-6.3 Astra";
const claude = "Opus 5.5";
const agents = [
  { name: "Codex", icon: "Codex", model: gpt },
  { name: "Claude Code", icon: "Claude", model: claude },
  { name: "Gemini CLI", icon: "Gemini CLI", model: "Gemini 3.5 Flash" },
  { name: "ChatGPT", icon: "ChatGPT", model: gpt },
  { name: "Grok Build", icon: "Grok Build", model: "Grok 4.7" },
  { name: "OpenCode", icon: "OpenCode", model: claude },
];

// Service marks from Simple Icons 16.40.0 (CC0). These are examples, not API integrations.
const services = [
  "GitHub",
  "Discord",
  "Reddit",
  "Steam",
  "X",
  "Facebook",
  "Notion",
];
const steps = [
  { label: "Mailbox", Icon: Inbox, at: 2 },
  { label: "Verify", Icon: MailCheck, at: 4 },
  { label: "Vault", Icon: KeyRound, at: 5 },
];
const complete = 6;
const example = (service: string) =>
  `Make me ${service === "X" ? "an" : "a"} ${service} account.`;

// Both the lines and buttons use seven equal-height rows. Stretch the SVG
// without scaling the strokes so the connections stay aligned at every width.
function Connections({ target }: { target: string }) {
  return (
    <svg
      className="demo-branches"
      viewBox="0 0 100 350"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {services.map((name, i) => {
        const y = 25 + i * 50;
        const d = `M0 175 C46 175 57 ${y} 100 ${y}`;
        return (
          <g key={name} data-selected={name === target}>
            <path d={d} />
            {name === target && (
              <path className="demo-pulse" pathLength="100" d={d} />
            )}
          </g>
        );
      })}
    </svg>
  );
}

function AgentPicker({
  agent,
  choose,
}: {
  agent: (typeof agents)[number];
  choose: (agent: (typeof agents)[number]) => void;
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        type="button"
        className="demo-picker"
        aria-label={`Choose demo model, ${agent.name} with ${agent.model}`}
      >
        <span data-integration={agent.icon}>{agent.name}</span>
        <small>{agent.model}</small>
        <ChevronDown size={14} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="demo-menu"
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={12}
        >
          <DropdownMenu.RadioGroup value={agent.name}>
            {agents.map((item) => (
              <DropdownMenu.RadioItem
                key={item.name}
                value={item.name}
                onSelect={() => choose(item)}
              >
                <span data-integration={item.icon}>{item.name}</span>
                <small>{item.model}</small>
                <DropdownMenu.ItemIndicator>
                  <Check size={15} />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

// This is a local illustration. The prompt only selects one of the seven
// examples. It never leaves the page or starts an actual signup.
export function SignupDemo() {
  const panel = useRef<HTMLElement>(null);
  const [agent, setAgent] = useState(agents[0]);
  const [target, setTarget] = useState("Steam");
  const [prompt, setPrompt] = useState(example("Steam"));
  const [stage, setStage] = useState(0);
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(false);
  const [editing, setEditing] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [error, setError] = useState(false);
  const [run, setRun] = useState(0);
  const status = [
    ["Ready to start", "Choose an agent or a platform"],
    [agent.name + " sent a request", "Connecting to EachID"],
    ["Mailbox selected", "studio@northwind.example"],
    ["Creating " + target + " account", "Password  •••• •••• ••••"],
    ["Email verified", target + " confirmation received"],
    ["Saving login", "Encrypted in your vault"],
    [target + " login saved", "studio@northwind.example"],
  ];
  const done = stage === complete;
  const playing = visible && !paused && !editing && !reduced;

  useEffect(() => {
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      setReduced(motion.matches);
      if (motion.matches) setStage(complete);
    };
    let onScreen = false;
    const update = () => setVisible(onScreen && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      update();
    });
    sync();
    observer.observe(panel.current!);
    document.addEventListener("visibilitychange", update);
    motion.addEventListener("change", sync);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
      motion.removeEventListener("change", sync);
    };
  }, []);

  useEffect(() => {
    // Hold the saved login on screen while the connection keeps pulsing.
    if (!playing || done) return;
    const timer = window.setTimeout(
      () => setStage(stage + 1),
      stage === 0 ? 2100 : 1650,
    );
    return () => clearTimeout(timer);
  }, [playing, done, stage, run]);

  function start(service: string, text = example(service), type = true) {
    setPrompt(text);
    setTarget(service);
    setPaused(false);
    setEditing(false);
    setError(false);
    setStage(reduced ? complete : type ? 0 : 1);
    setRun((v) => v + 1);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const match = services.find((name) =>
      new RegExp("\\b" + name + "\\b", "i").test(prompt),
    );
    if (!match) {
      setError(true);
      setPaused(true);
      return;
    }
    start(match, prompt.trim(), false);
  }

  return (
    <section
      ref={panel}
      className="signup-demo"
      aria-label="Account setup demo"
      data-playing={playing}
      data-started={stage > 0}
      data-done={done}
    >
      <div className="demo-top">
        <h2>Account setup demo</h2>
        <div>
          {!reduced && !editing && (
            <button
              type="button"
              aria-label={paused ? "Play demo" : "Pause demo"}
              onClick={() => setPaused(!paused)}
            >
              {paused ? <Play size={15} /> : <Pause size={15} />}
            </button>
          )}
          <button
            type="button"
            aria-label={reduced ? "Reset demo" : "Replay demo"}
            onClick={() => start(reduced ? "Steam" : target)}
          >
            <RotateCcw size={16} />
          </button>
        </div>
      </div>
      <div className="demo-map">
        <div className="demo-source">
          <span data-integration={agent.icon} aria-hidden="true" />
          <div>
            <strong>{agent.name}</strong>
            <small>AI agent</small>
          </div>
        </div>
        <svg
          className="demo-input-line"
          viewBox="0 0 100 350"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M0 175 H100" />
          <path className="demo-pulse" pathLength="100" d="M0 175 H100" />
        </svg>
        <div className="demo-core" aria-label="EachID">
          <div className="demo-arch">
            <div className="demo-print" />
            <strong>
              Each<span>ID</span>
            </strong>
          </div>
          {steps.map(({ label, Icon, at }) => (
            <span className="demo-chip" key={label} data-active={stage >= at}>
              {stage > at ? <Check /> : <Icon />}
              {label}
            </span>
          ))}
        </div>
        <Connections target={target} />
        <div
          className="demo-targets"
          role="group"
          aria-label="Choose an example platform"
        >
          {services.map((name) => (
            <button
              key={name}
              type="button"
              aria-label={name}
              aria-pressed={target === name}
              title={name}
              onClick={() => start(name)}
            >
              <img
                src={"/images/accounts/" + name.toLowerCase() + ".svg"}
                loading="lazy"
                width="23"
                height="23"
                alt=""
              />
              <span>{name}</span>
              {done && target === name && <CircleCheck size={16} />}
            </button>
          ))}
        </div>
      </div>
      <div className="demo-status" role="status" aria-atomic="true">
        <strong key={stage}>
          {done && <CircleCheck size={17} />}
          {status[stage][0]}
        </strong>
        <small>{status[stage][1]}</small>
      </div>
      <form className="demo-composer" onSubmit={submit} data-ph-no-capture>
        <div className="demo-question">
          <input
            type="text"
            autoComplete="off"
            aria-label="Example signup prompt"
            value={prompt}
            aria-invalid={error}
            maxLength={100}
            placeholder="Make me a Steam account."
            onChange={(event) => {
              setPrompt(event.target.value);
              setEditing(true);
              setStage(0);
              setError(false);
            }}
          />
          {stage === 0 && !editing && !reduced && (
            <span key={run} className="demo-typing" aria-hidden="true">
              {prompt}
            </span>
          )}
        </div>
        <div className="demo-tools">
          <AgentPicker
            agent={agent}
            choose={(item) => {
              setAgent(item);
              if (!editing) start(target);
            }}
          />
          <button
            type="submit"
            aria-label="Run signup demo"
            disabled={!prompt.trim()}
          >
            <ArrowUp size={20} />
          </button>
        </div>
      </form>
      {error ? (
        <p role="alert">
          Choose one of the seven platforms above to try its demo.
        </p>
      ) : (
        <p>Simulation only. No real accounts are created.</p>
      )}
    </section>
  );
}
