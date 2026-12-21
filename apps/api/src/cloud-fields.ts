import type { Locator, Page } from "playwright-core";

type AccountFields = { email: Locator[]; password: Locator[]; handle: Locator[] };

// Keep a single credential surface together. Only field positions and their
// roles leave the page, never its labels, input values or surrounding text.
export async function accountFields(page: Page, task: "signup" | "signin"): Promise<AccountFields> {
  const inputs = page.locator(
    'input:enabled:not([readonly], [inert] *, [aria-disabled=true i], [aria-disabled=true i] *, ' +
    '[aria-readonly=true i], [aria-hidden=true i], [aria-hidden=true i] *, [role=searchbox], [role=search] *)',
  ).filter({ visible: true });
  const positions = await inputs.evaluateAll((nodes, task) => {
    type Group = { email: number[]; username: number[]; handle: number[]; password: number[]; unsafe: boolean };
    const groups = new Map<Element, Group>();
    const exact = (s: string) => s.trim().toLowerCase()
      .replace(/(?:\(\s*required\s*\)|\*)\s*$/i, "").replace(/[\s._:：\-*]/g, "");
    function accessible(el: Element) {
      const ids = el.getAttribute("aria-labelledby")?.trim().split(/\s+/) ?? [];
      return ids.map(id => document.getElementById(id)?.textContent).join(" ").trim() ||
        el.getAttribute("aria-label") || "";
    }
    const email = /^(?:(?:confirm|repeat|reenter|enter(?:your)?|your|login|account|user)?email(?:address|confirmation)?|email(?:address)?or(?:username|phone)|(?:username|phone)oremail(?:address)?|courriel|adressemail|adresseemail|correoelectrónico|correo|endereço(?:de)?email|emailadresse|электроннаяпочта|メールアドレス|邮箱|电子邮箱|البريدالإلكتروني)$/;
    const username = /^(?:username|userhandle|handle|chooseausername|createausername|loginname|nomd['’]utilisateur|usuario|nombredeusuario|benutzername|nomedeusuário|ユーザー名|用户名|اسمالمستخدم)$/;
    const unrelated = /^(?:name|(?:your)?(?:full|first|last|family|given|real|legal|display|cardholder|company)name|nomcomplet|nombrecompleto|vollständigername|nomecompleto|phone|mobile|address|search|query|q|pin|passcode|otp|(?:otp|onetime|security|verification|access|invite|postal|zip|promo)?code|(?:recovery|alternate|parent|backup|billing|contact|friend)email(?:address)?|(?:email)?newsletter)$/;
    const payment = /^(?:cardnumber|creditcard|creditcardnumber|ccnumber|cardholder|cvc|cvv|cardsecuritycode)$/;
    const reset = /^(?:reset|change|update|recover|forgot)(?:your)?password$|^(?:oldpassword|confirmpin|securityanswer)$/;

    nodes.forEach((node, index) => {
      if (!(node instanceof HTMLInputElement)) return;
      const root = node.form ?? node.closest('[role=form], dialog, [role=dialog]') ?? document.body;
      let group = groups.get(root);
      if (!group) {
        group = { email: [], username: [], handle: [], password: [], unsafe: false };
        groups.set(root, group);
      }
      const auto = node.autocomplete.split(/\s+/);
      const labels = [accessible(node), ...Array.from(node.labels ?? [], label => label.textContent ?? "")];
      const hints = [...labels, node.name, node.id, node.placeholder].map(exact);
      if (auto.some(s => s.startsWith("cc-")) || hints.some(s => reset.test(s) || payment.test(s))) group.unsafe = true;
      if (!["email", "text", "password"].includes(node.type)) return;
      if (hints.some(s => unrelated.test(s)) || auto.some(s =>
        /^(?:one-time-code|name|given-name|family-name|nickname|tel|organization|street-address)$/.test(s))) return;
      if (node.type === "password") {
        if (auto.includes(task === "signup" ? "current-password" : "new-password")) group.unsafe = true;
        group.password.push(index);
      } else if (node.type === "email" || auto.includes("email") || hints.some(s => email.test(s))) {
        group.email.push(index);
      } else if (auto.includes("username") || hints.some(s => username.test(s) || /^(?:login|identifier|userid|user)$/.test(s))) {
        group.username.push(index);
        const required = node.required || node.getAttribute("aria-required") === "true" || labels.some(s => /\*\s*$/.test(s));
        if (required && hints.some(s => username.test(s))) group.handle.push(index);
      }
    });

    const candidates = [];
    for (const [root, group] of groups) {
      if (group.unsafe || group.password.length > (task === "signup" ? 2 : 1)) continue;
      const email = group.email.length || task === "signup" ? group.email : group.username;
      if (!email.length && !group.password.length) continue;
      if (email.length > (task === "signup" ? 2 : 1)) continue;
      const intent = [accessible(root), root.id, root.getAttribute("name") ?? ""];
      for (const node of root.querySelectorAll('button, input[type=submit], h1, h2, [role=heading], [role=button]')) {
        if (!node.getClientRects().length || getComputedStyle(node).visibility === "hidden") continue;
        intent.push(accessible(node) || node.textContent || "");
      }
      const names = intent.map(s => exact(s).replace(/form$/, ""));
      if (names.some(s => reset.test(s) || /^(?:search|newsletter|subscribe|contactus|checkout|payment|pay(now)?|placeorder|sendmessage)$/.test(s))) continue;
      const signup = names.some(s => /^(?:signup(?:forfree)?|create(?:an?|my|your)?account|register(?:now)?|join(?:now)?|getstarted|s['’]inscrire|crearcuenta|registrarse|registrieren|criarconta|新規登録|注册|إنشاءحساب)$/.test(s));
      const signin = names.some(s => /^(?:signin|login|connexion|seconnecter|iniciarsesión|anmelden|entrar|ログイン|登录|تسجيلالدخول)$/.test(s));
      const matching = task === "signup" ? signup : signin;
      if (!matching && (signup || signin)) continue;
      const next = names.some(s => /^(?:next|continue|suivant|continuer|siguiente|continuar|weiter|次へ|继续|التالي)$/.test(s));
      if ((!email.length || !group.password.length) && !matching && !next) continue;
      const handle = task === "signup" && email.length && group.handle.length === 1 ? group.handle : [];
      candidates.push({
        email, password: group.password, handle,
        modal: !!root.closest("dialog[open], [role=dialog]"), matching,
      });
    }
    let choices = candidates.some(c => c.modal) ? candidates.filter(c => c.modal) : candidates;
    if (choices.some(c => c.matching)) choices = choices.filter(c => c.matching);
    return choices.length === 1 ? choices[0] : null;
  }, task);
  if (!positions) return { email: [], password: [], handle: [] };
  const plain = page.locator('input:not([type]), input[type=text i], input[type=email i]');
  const masked = page.locator('input[type=password i]');
  return {
    email: positions.email.map(i => inputs.nth(i).and(plain)),
    password: positions.password.map(i => inputs.nth(i).and(masked)),
    handle: positions.handle.map(i => inputs.nth(i).and(plain)),
  };
}
