import type { Locator, Page } from "playwright-core";
import type { AccountState } from "./cloud-provider";
import { accountFields } from "./cloud-fields";

const names = {
  signup: /^(?:sign ?up(?: for free)?|create (?:an? |my |your )?account|register(?: now)?|join(?: now)?|get started|s['’]inscrire|crear cuenta|registrarse|registrieren|criar conta|新規登録|注册|إنشاء حساب)$/i,
  signin: /^(?:sign ?in|log ?in|connexion|se connecter|iniciar sesión|anmelden|entrar|ログイン|登录|تسجيل الدخول)$/i,
  email: /^(?:(?:sign ?up|sign ?in|log ?in|register|continue|join|create account) (?:with|via|using) (?:an? |your )?e-?mail(?: address)?|use (?:my |your )?e-?mail(?: instead)?)$/i,
  next: /^(?:next|continue|suivant|continuer|siguiente|continuar|weiter|次へ|继续|التالي)$/i,
  menu: /^(?:open )?(?:my account|account menu|user menu|profile menu|my profile|profile|account)$/i,
};

async function opener(page: Page, name: RegExp) {
  const control = page.getByRole("link", { name }).or(page.getByRole("button", { name, disabled: false }))
    .filter({ visible: true }).first();
  if (!await control.count()) return;
  if (await control.evaluate(el => {
    if (el instanceof HTMLButtonElement) return el.type === "button" || !el.form;
    return el instanceof HTMLAnchorElement && el.origin === location.origin && el.protocol === "https:" &&
      !el.hasAttribute("download") && (!el.target || el.target === "_self") && !el.closest("form");
  })) return control;
}

// Derive a bounded action space from live account controls only. The model
// chooses intent, never a selector, destination or value from the website.
export async function accountActions(page: Page, state: AccountState) {
  const { goal, submitted, recentActions } = state;
  const options = new Map<string, Locator>();
  const fields = await accountFields(page, goal);
  for (const key of ["email", "handle", "password"] as const) state.fields[key] = fields[key].length;
  if (submitted) {
    if (!recentActions.includes("open account menu")) {
      const menu = await opener(page, names.menu);
      if (menu) options.set("open account menu", menu);
    }
    return { options, fields };
  }
  if (!fields.email.length && !fields.password.length) {
    const email = await opener(page, names.email);
    if (email && !recentActions.includes("choose email") &&
        !await email.evaluate((el, task) =>
          (task === "signup" ? /sign ?in|log ?in/i : /sign ?up|register|join|create account/i).test(el.textContent ?? ""), goal))
      options.set("choose email", email);
    const open = await opener(page, names[goal]);
    if (open && !recentActions.includes("open " + goal)) options.set("open " + goal, open);
    return { options, fields };
  }
  // Never send a password to a standalone prompt unrelated to a prior email step.
  if (!fields.email.length && !state.emailStepComplete) return { options, fields };
  for (const key of ["email", "handle", "password"] as const) {
    for (const field of fields[key]) {
      if (!(await field.inputValue())) {
        options.set("fill " + key, field);
        break;
      }
    }
  }
  if (options.size) return { options, fields };
  const anchor = fields.password[0] ?? fields.email[0];
  const scope = anchor.locator("xpath=ancestor::*[self::form or @role='form' or self::dialog or @role='dialog'][1]");
  const root = await scope.count() ? scope : page.locator("body");
  const submit = root.getByRole("button", { disabled: false }).filter({ visible: true });
  const matching = submit.and(root.getByRole("button", { name: names[goal] }));
  const next = submit.and(root.getByRole("button", { name: names.next }));
  if (fields.password.length) {
    const count = await matching.count();
    // A generic Continue button cannot disambiguate multiple signup buttons.
    if (goal === "signup" && count > 1) return { options, fields };
    if (count === 1) options.set("click " + goal, matching);
    else {
      const fallback = next.or(submit.and(root.getByRole("button", { name: /^submit$/i })));
      if (await fallback.count() === 1) options.set("click " + goal, fallback);
    }
  } else if (!state.emailStepComplete && await next.count() === 1) {
    options.set("advance email", next);
  }
  return { options, fields };
}

export async function matchingAccount(
  button: Locator, fields: Awaited<ReturnType<typeof accountFields>>, email: string,
  password: string | undefined, handle: string, emailStepComplete: boolean,
) {
  if ((!fields.email.length && !emailStepComplete) || (!!password !== !!fields.password.length)) return false;
  const target = await button.elementHandle();
  try {
    const passwordCount = await target.evaluate(control => {
      if (!(control instanceof HTMLButtonElement || control instanceof HTMLInputElement)) return -1;
      if (control.form) return Array.from(control.form.elements).filter(el =>
        el instanceof HTMLInputElement && el.type === "password" && !el.matches(":disabled")).length;
      const root = control.closest("[role=form],dialog,[role=dialog]") ?? document.body;
      return root.querySelectorAll("input[type=password i]:enabled").length;
    });
    if (passwordCount !== fields.password.length) return false;
    for (const [inputs, expected] of [
      [fields.email, email], [fields.handle, handle], [fields.password, password],
    ] as const) {
      for (const input of inputs) {
        // Compare only in the worker. Never pass an expected secret into page JS.
        if (await input.inputValue() !== expected) return false;
        if (!await input.evaluate((el, control) => {
          if (!(el instanceof HTMLInputElement) ||
              !(control instanceof HTMLButtonElement || control instanceof HTMLInputElement)) return false;
          if (el.form) return el.form === control.form && new URL(el.form.action).origin === location.origin &&
            (!control.hasAttribute("formaction") || new URL(control.formAction).origin === location.origin);
          const scope = "[role=form],dialog,[role=dialog]";
          return !control.form && el.closest(scope) === control.closest(scope);
        }, target)) return false;
      }
    }
    return true;
  } finally {
    await target.dispose();
  }
}
