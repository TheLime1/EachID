import type { Locator, Page } from "playwright-core";

// Match the whole accessible name. A mention of terms in a footer, a cookie
// notice or an unrelated opt-in is not enough to authorize an action.
const documentName = /(?:(?:the|our) )?(?:(?:new|updated|revised) )?(?:terms(?: of (?:service|use)| (?:and|&) conditions)?|privacy (?:policy|notice|terms)|(?:end[- ]user )?licen[cs]e agreement(?: \(EULA\))?|EULA)/i;
const documents = documentName.source + "(?:(?:,? (?:and|&) |, )" + documentName.source + ")*";
const agreement = new RegExp(
  "^(?:(?:I )?(?:(?:have )?read and )?(?:agree to|accept|acknowledge) |" +
    "we(?: have|['’]ve) updated |please (?:review|accept) )?" + documents + "[.]?(?: ?[*])?$", "i",
);
const checkboxAgreement = new RegExp(
  agreement.source + "|^I agree to the Terms of Service and acknowledge the Privacy Policy[.]?$", "i",
);
const acceptance = new RegExp(
  "^(?:I )?(?:agree|accept)(?: (?:to )?" + documents + ")?(?: (?:and|&) continue)?$", "i",
);

async function scrollAgreement(control: Locator) {
  await control.evaluate((element) => {
    const scope = element.closest("dialog, [role=dialog], [role=alertdialog], main") ?? document.body;
    for (const pane of [scope, ...scope.querySelectorAll("*")]) {
      if (pane.clientHeight && pane.scrollHeight > pane.clientHeight &&
          /^(auto|scroll)$/.test(getComputedStyle(pane).overflowY)) {
        pane.scrollTop = pane.scrollHeight;
      }
    }
    if (!scope.matches("dialog, [role=dialog], [role=alertdialog]"))
      window.scrollTo(0, document.documentElement.scrollHeight);
  });
}

// Handle one step, then let the driver recheck the origin, job and live UI.
// No page content or agreement text is passed to the model.
export async function handleAgreement(page: Page): Promise<"handled" | "disabled" | "none"> {
  const dialogs = page.locator("dialog, [role=dialog], [role=alertdialog]").filter({ visible: true });
  const inDialog = await dialogs.count() > 0;
  const scope = inDialog ? dialogs.last() : page.locator("body");
  const boxes = scope.getByRole("checkbox", { name: checkboxAgreement, checked: false });
  const enabled = boxes.and(page.getByRole("checkbox", { disabled: false })).first();
  if (await enabled.isVisible()) {
    await enabled.check();
    return "handled";
  }
  if (await boxes.count()) {
    await scrollAgreement(boxes.first());
    return "disabled";
  }

  const accept = scope.getByRole("button", { name: acceptance });
  if (await accept.count() !== 1) return "none";
  // Generic "Accept" needs an agreement prompt. An unrelated checkbox on
  // the signup page must not make a cookie banner eligible.
  const identified =
    await accept.and(page.getByRole("button", { name: documentName })).count() ||
    await scope.getByRole("heading", { name: agreement }).count() ||
    (inDialog && (
      await scope.and(page.getByRole("dialog", { name: agreement })).count() ||
      await scope.locator("p, label, legend").filter({ hasText: agreement, visible: true }).count()
    ));
  if (!identified) return "none";

  // Credential submissions must go through the driver's matching-form,
  // single-submission and Vault checks, even if labelled "I agree".
  if (await accept.evaluate((element) =>
    (element instanceof HTMLButtonElement || element instanceof HTMLInputElement) &&
    element.type === "submit" && !!element.form?.querySelector("input:not([type=hidden],[type=checkbox],[type=submit])")
  )) return "none";

  if (!(await accept.isEnabled())) {
    await scrollAgreement(accept);
    return "disabled";
  }
  await accept.click();
  await accept.waitFor({ state: "hidden" });
  return "handled";
}
