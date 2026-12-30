import { SignupIllustration } from "./signup-illustration";

const steps = [
  {
    art: "cloud",
    title: "Launch a browser",
    detail: "EachID queues the signup and opens an isolated browser through Browser Use.",
  },
  {
    art: "form",
    title: "Fill out the form",
    detail: "EachID fills in your agent’s email address and can solve reCAPTCHA if it appears.",
  },
  {
    art: "mail",
    title: "Verify the email",
    detail: "EachID opens the verification link or enters the code sent to your agent’s inbox.",
  },
  {
    art: "vault",
    title: "Save the login",
    detail: "Once the site confirms signup, EachID saves the login in your encrypted vault.",
  },
] as const;

export function HowItWorks() {
  return (
    <section id="how-it-works" className="signup-flow" aria-labelledby="flow-title">
      <h2 id="flow-title">How it works</h2>
      <ol className="flow-steps">
        {steps.map(({ art, title, detail }, index) => (
          <li key={art}>
            <div className="flow-art" aria-hidden="true">
              <SignupIllustration art={art} />
            </div>
            <div>
              <h3>
                <span aria-hidden="true">0{index + 1}</span>
                {title}
              </h3>
              <p>{detail}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
