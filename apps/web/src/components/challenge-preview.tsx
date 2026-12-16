// The screenshots show the actual widgets at the point the timer stopped.
// The landscape and overlays are illustrations, with no live challenge embedded.
export function ChallengePreview({ scene }: { scene: string }) {
  const google = scene === "checkbox";
  const puzzle = scene === "puzzle";
  return (
    <div className={"bm-scene bm-" + scene}>
      <svg viewBox="0 0 480 240" aria-hidden="true">
        <defs>
          <linearGradient id="bm-sky" x2="0" y2="1">
            <stop stopColor={puzzle ? "#446693" : google ? "#377784" : "#714881"} />
            <stop offset=".54" stopColor={puzzle ? "#ffbf89" : google ? "#a4d9b9" : "#f8aa8d"} />
            <stop offset="1" stopColor="#fef0b4" />
          </linearGradient>
          <path id="bm-tree" d="M0 0l-6 16 3-1-6 13 4-1-8 16h26L5 27l4 1-6-13 3 1Z" />
          <g id="bm-landscape">
            <path fill="url(#bm-sky)" d="M0 0h480v240H0z" />
            <circle cx="284" cy="87" r="47" fill="#fff8cb" />
            <path fill="#fff0d6" opacity=".48" d="M0 57l77-8 24 4 80 4zm315 19 56-5 17-8 92 2v11zM146 93l66-5 64 5Z" />
            <path fill="#856d87" d="M0 115 68 80l46 23 81-54 58 53 17-7 29 17 40-30 54 24 57-39 30 21v152H0Z" />
            <path fill="#ffe1c2" d="m142 84 53-35 58 53-44-28 4 12-22-18-6 11-4-7zm166 21 31-23 54 24-43-11-10-7-9 8-2-3Z" />
            <path fill="#515478" d="m0 72 71 37 22-7 39 22 40-26 38 17 39 15 35-15 27 6 75-54 94 54v119H0Z" />
            <path fill="#363e5b" d="m0 92 57 22 86 12 49 22 92 4 56-22 62-12 78-36v158H0Z" />
            <path fill="#f9b38f" d="M154 148h207l-36 12-51 4 56 9-151 34-95-14 140-21-35-10 59-6Z" />
            <path fill="#fff2ba" d="M256 151h55l-36 4h19l-40 3 29-4z" />
            <path fill="#131f33" d="m0 119 176 76 110-9 194-61v115H0Z" />
            <g fill="#131f33">
              {Array.from({ length: 38 }, (_, i) => {
                const x = i * 13;
                const scale = .6 + (i * 17 % 13) / 10;
                const y = 110 + Math.min(x, 480 - x) * .4 - scale * 24;
                return <use key={i} href="#bm-tree" transform={`translate(${x} ${y}) scale(${scale})`} />;
              })}
            </g>
          </g>
          <path id="bm-cut" d="M285 60h24a10 10 0 1 1 16 0h24v24a10 10 0 1 0 0 16v24h-64v-24a10 10 0 1 1 0-16Z" />
          <clipPath id="bm-piece-clip"><use href="#bm-cut" /></clipPath>
        </defs>
        <use href="#bm-landscape" />
        {puzzle && <>
          <use href="#bm-cut" fill="#081225" opacity=".78" stroke="white" strokeDasharray="4 4" />
          <g className="bm-piece">
            <use href="#bm-landscape" clipPath="url(#bm-piece-clip)" />
            <use href="#bm-cut" fill="none" stroke="white" strokeWidth="2" />
          </g>
        </>}
        {scene === "image" && <>
          <path d="M120 0v240M240 0v240M360 0v240M0 80h480M0 160h480" stroke="white" opacity=".72" strokeWidth="3" />
          {[[120, 0], [120, 80], [240, 80]].map(([x, y], i) => (
            <g transform={`translate(${x} ${y})`} key={i}>
              <g className="bm-tile" style={{ animationDelay: i * .5 + .9 + "s" }}>
                <rect x="2" y="2" width="116" height="76" fill="#bafa2630" stroke="var(--lime)" strokeWidth="4" />
                <circle cx="19" cy="19" r="11" fill="var(--lime)" />
                <path d="m14 19 4 4 7-8" stroke="black" strokeWidth="2.5" fill="none" />
              </g>
            </g>
          ))}
        </>}
      </svg>
      <img src={google ? "/images/benchmark/recaptcha.png" : "/images/benchmark/prosopo.png"}
        width={google ? 304 : 302} height={google ? 78 : 80}
        alt={google ? "Google reCAPTCHA checkbox" : "Prosopo verification checkbox"} />
    </div>
  );
}
