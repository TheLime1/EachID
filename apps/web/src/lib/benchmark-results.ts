// Dec 14, 2026. Fixed, anonymized test series. Never append workspace runs.
// Seconds per run: elapsed, registration, email, logout, fresh sign-in, then retry count.
// Elapsed time includes the transitions between phases.
const logins = [
  [31.6, 12.13, 5.6, 2.21, 11.27, 0],
  [28.32, 9.3, 4.36, 4, 10.22, 0],
  [28.64, 9.68, 4.75, 3.54, 10.17, 0],
  [27.05, 9.32, 4.08, 2.3, 10.87, 0],
  [28.93, 10.13, 5.96, 2.9, 9.45, 0],
  [26.92, 9.69, 4.55, 2.17, 10.01, 0],
  [27.79, 10.06, 4.6, 2.26, 10.41, 0],
  [28.01, 9.95, 4.73, 2.37, 10.5, 0],
  [28.25, 9.48, 5.17, 2.29, 10.86, 0],
  [27.62, 10.3, 4.11, 2.45, 10.29, 0],
] as const;

// Time to a visible widget container after checking form fields, in ms.
// Null denotes timeout. No challenge interaction or form submission.
export const forms = [
  {
    name: "Prosopo Puzzle",
    demo: "https://demo.prosopo.io/puzzle-implicit.html",
    scene: "puzzle",
    ms: [1278, 914, 691, 756, 699, 2371, 936, 647, 644, 691],
  },
  {
    name: "Prosopo Image",
    demo: "https://demo.prosopo.io/image-implicit.html",
    scene: "image",
    ms: [709, 596, 635, 788, 852, 748, 681, 735, 728, 936],
  },
  {
    name: "Google reCAPTCHA",
    demo: "https://www.google.com/recaptcha/api2/demo",
    scene: "checkbox",
    ms: [null, 774, 706, 725, 767, 1106, 771, 710, 712, 781],
  },
];
export const mean = (values: number[]) =>
  values.reduce((total, v) => total + v, 0) / values.length;
export const durations = logins.map((run) => run[0]);
export const readyTimes = (times: (number | null)[]) =>
  times.filter((v): v is number => v !== null);
export const successfulChecks = forms.flatMap((form) => readyTimes(form.ms));
export const phases = [
  "Registration",
  "Email verification",
  "Sign-out",
  "Fresh sign-in",
].map((name, i) => ({
  name,
  seconds: mean(logins.map((run) => run[i + 1])),
}));
