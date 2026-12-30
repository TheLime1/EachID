import { AtSign, Check, Cloud, KeyRound, LockKeyhole, MousePointer2 } from "lucide-react";
import { useId } from "react";

type Art = "cloud" | "form" | "mail" | "vault";

export function SignupIllustration({ art }: { art: Art }) {
  const id = useId();
  const metal = `url(#${id}-metal)`;
  const edge = `url(#${id}-edge)`;
  const face = { fill: metal, stroke: edge };
  const inset = { fill: "#101114", stroke: "#ffffff29" };
  return (
    <svg viewBox="0 0 160 120" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-metal`} x2=".35" y2="1">
          <stop stopColor="#36383c" />
          <stop offset=".52" stopColor="#202226" />
          <stop offset="1" stopColor="#131417" />
        </linearGradient>
        <linearGradient id={`${id}-edge`} x2=".25" y2="1">
          <stop stopColor="#85888a" />
          <stop offset="1" stopColor="#38393d" />
        </linearGradient>
      </defs>
      {art === "cloud" && (
        <>
          <rect x="36" y="13" width="108" height="76" rx="10" {...face} opacity=".6" />
          <rect x="26" y="22" width="110" height="76" rx="10" {...face} />
          <rect x="16" y="31" width="112" height="76" rx="10" {...face} />
          <path d="M16 48H128" stroke="#ffffff26" />
          {[27, 34, 41].map(x => <circle key={x} cx={x} cy="40" r="1.8" fill="#a8aaa9" />)}
          <Cloud x="51" y="56" size={42} strokeWidth={1.4} />
        </>
      )}
      {art === "form" && (
        <>
          <rect x="18" y="22" width="124" height="78" rx="12" {...face} />
          <rect x="28" y="32" width="104" height="24" rx="6" {...inset} />
          <AtSign x="35" y="37" size={14} color="#c2c4c5" />
          <path d="M57 44H109" stroke="#aaaeb2" strokeWidth="4" strokeLinecap="round" />
          <rect x="28" y="64" width="104" height="24" rx="6" {...inset} />
          <LockKeyhole x="35" y="69" size={14} color="#c2c4c5" />
          {Array.from({ length: 7 }, (_, i) => (
            <circle key={i} cx={58 + i * 8} cy="76" r="2" fill="#e4e6e3" />
          ))}
          <MousePointer2 x="107" y="69" size={42} fill="currentColor" stroke="#101114" strokeWidth={1.3} />
        </>
      )}
      {art === "mail" && (
        <>
          <path d="M24 47 74 14Q80 10 86 14L136 47V98H24Z" {...face} />
          <rect x="36" y="24" width="88" height="66" rx="7" fill="#e7e9e4" stroke="white" />
          <text x="80" y="49" textAnchor="middle" fill="#16181b" fontFamily="var(--mono)" fontSize="16" fontWeight="700" letterSpacing="1">482 916</text>
          <path d="M24 47 80 80 136 47V96Q136 106 126 106H34Q24 106 24 96Z" {...face} />
          <path d="M26 103 73 72Q80 68 87 72L134 103" {...face} />
          <circle cx="124" cy="93" r="16" fill="currentColor" stroke="#131417" strokeWidth="3" />
          <Check x="115" y="84" size={18} strokeWidth={3} color="#121416" />
        </>
      )}
      {art === "vault" && (
        <>
          <rect x="30" y="13" width="100" height="94" rx="15" {...face} />
          <rect x="38" y="21" width="84" height="78" rx="10" {...inset} />
          <rect x="41" y="24" width="78" height="72" rx="8" {...face} />
          {[33, 72].map(y => <rect key={y} x="35" y={y} width="9" height="15" rx="3" {...face} />)}
          <circle cx="80" cy="60" r="27" {...inset} />
          <circle cx="80" cy="60" r="23" stroke="#a7aaae" strokeWidth="3" strokeDasharray="1 5" />
          <circle cx="80" cy="60" r="18" {...face} />
          <KeyRound x="70" y="50" size={20} />
        </>
      )}
    </svg>
  );
}
