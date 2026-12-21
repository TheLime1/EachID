import { expect, test } from "bun:test";
import { chromium, type Locator } from "playwright-core";
import { accountFields } from "./cloud-fields";

test.skipIf(!process.env.CHROMIUM_PATH)("account fields stay within a visible credential form and recognize labeled inputs without typing", async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage();
    const names = (items: Locator[]) => Promise.all(items.map(item => item.getAttribute("id")));
    async function fields(html: string, task: "signup" | "signin" = "signup") {
      await page.setContent(html);
      const result = await accountFields(page, task);
      return { email: await names(result.email), password: await names(result.password), handle: await names(result.handle) };
    }
    const empty = { email: [], password: [], handle: [] };
    const basic = { email: ["e"], password: ["p"], handle: [] };
    expect(await fields('<form><input id=e type=email><input id=p type=password></form>')).toEqual(basic);
    expect(await fields('<input id=e name=email><input id=p type=password>')).toEqual(basic);
    expect(await fields('<form><input id=e type=email><button>Next</button></form>'))
      .toEqual({ ...empty, email: ["e"] });
    expect(await fields('<form><input type=password id=p><button>Continue</button></form>'))
      .toEqual({ ...empty, password: ["p"] });
    expect(await fields('<form><input id=e aria-label="Adresse e-mail"><input id=c name=confirmEmail><input id=p type=password></form>'))
      .toEqual({ ...basic, email: ["e", "c"] });
    expect(await fields('<form><input id=e autocomplete=username><input id=p type=password autocomplete=current-password></form>', "signin"))
      .toEqual(basic);
    expect(await fields('<form><input id=e aria-label="Email or username"><input id=p type=password></form>', "signin"))
      .toEqual(basic);
    expect(await fields(`
      <form><input type=email><button>Subscribe</button></form>
      <form><input type=email><input type=password><button>Log in</button></form>
      <form>
        <label for=e>Correo electrónico *</label><input id=e>
        <span id=handle>Nombre de usuario</span><input id=u aria-labelledby=handle aria-required=true>
        <input type=password autocomplete=new-password id=p>
        <input type=password name=confirmPassword id=c>
        <button>Crear cuenta</button>
      </form>`)).toEqual({ email: ["e"], password: ["p", "c"], handle: ["u"] });
    expect(await fields(`
      <form>
        <input type=email id=e><input id=p type=password>
        <input name=username placeholder="Full name" required>
        <input name=username autocomplete=given-name required>
        <input aria-label="Username">
        <input type=search required><input readonly type=password>
        <input type=password autocomplete=one-time-code>
        <input type=password name=pin>
        <input type=email disabled><input type=email aria-disabled=true>
        <fieldset disabled><input type=email></fieldset>
        <div hidden><input type=email></div>
        <div inert><input type=email></div>
      </form>`)).toEqual(basic);
    expect(await fields('<form><input type=email id=e><input id=u required name=username><input type=password id=p></form>', "signin"))
      .toEqual(basic);
    expect(await fields('<form><input type=email id=e><input id=u required name=username><input type=password id=p></form>'))
      .toEqual({ ...basic, handle: ["u"] });
    expect(await fields('<form><input type=email><input autocomplete=cc-number><input type=password><button>Continue</button></form>')).toEqual(empty);
    expect(await fields('<form><input type=email><input type=number name=card_number><input type=password><button>Continue</button></form>')).toEqual(empty);
    expect(await fields('<div role=search><input name=email><input type=password><button>Continue</button></div>')).toEqual(empty);
    expect(await fields('<form><input type=email><input type=password><button>Sign in</button></form>')).toEqual(empty);
    expect(await fields('<form><input type=email><input type=password><button>Reset password</button></form>')).toEqual(empty);
    expect(await fields('<form><input type=email><button>Subscribe</button></form>')).toEqual(empty);
    expect(await fields('<form><input type=email><input type=password></form>'.repeat(2))).toEqual(empty);
    expect(await fields(`
      <form><input type=email><input type=password></form>
      <dialog open><form><input id=e placeholder="E-mail"><input id=p type=password></form></dialog>`)).toEqual(basic);
    expect(await page.locator("#e").inputValue()).toBe("");
    expect(await page.locator("#p").inputValue()).toBe("");
  } finally {
    await browser.close();
  }
}, 20000);
