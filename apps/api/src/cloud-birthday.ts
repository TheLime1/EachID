import { randomInt } from "node:crypto";
import type { Locator } from "playwright-core";

type Birthday = { year: number; month: number; day: number };
type Part = keyof Birthday;
const parts = ["year", "month", "day"] as const;
const pad = (n: number) => String(n).padStart(2, "0");
const months = "January February March April May June July August September October November December".split(" ");

// One draw per signup, retained across re-renders. Never try a different
// date in response to validation or send it to the decision model.
export function profileBirthday(draw: (min: number, max: number) => number = randomInt): Birthday {
  const year = draw(1990, 2006);
  const month = draw(1, 13);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { year, month, day: draw(1, last + 1) };
}

const birthday = /^(?:profile )?(?:birth[ _-]?(?:day|date)|date of birth|dob|bday)\s*[:*]?$/i;
const privateDetail = /\b(?:age|aged|years? old|or older|(?:under|at least|over) \d{1,2}(?!\d| (?:characters?|letters?|digits?))|identity|eligibility|eligible|recovery|recover your account|(?:actual|real|legal|accurate|true) (?:date of birth|birth ?(?:day|date))|government[- ]issued|photo ID)\b/i;

function component(form: Locator, group: Locator, part: Part) {
  const name = new RegExp("^(?:birth(?:day|date)?|dob|bday)[ ._-]?" + part + "\\s*[:*]?$", "i");
  const fields = form.locator("input:is([type=text],[type=number],[type=tel],:not([type])), select, button[type=button][role=combobox]");
  return fields.and(
    form.locator('[autocomplete~="bday-' + part + '"], [name="birthDate.' + part + '" i], [name="birth_' + part + '" i], [name="birth' + part + '" i], [name="dob_' + part + '" i]')
      .or(form.getByLabel(name))
      .or(group.getByLabel(new RegExp("^" + part + "\\s*[:*]?$", "i")))
      .or(group.locator('[name="' + part + '" i], [placeholder="' + part + '" i]')),
  ).filter({ visible: true });
}

function choice(part: Part, value: number) {
  const month = months[value - 1];
  const names = part === "month" ? "|" + month + "|" + month.slice(0, 3) : "";
  return new RegExp("^(?:0?" + value + names + ")$", "i");
}

async function selectPart(field: Locator, part: Part, value: number) {
  const match = choice(part, value);
  const tag = await field.evaluate(el => el.tagName);
  if (tag === "BUTTON") {
    await field.click();
    const list = field.page().getByRole("listbox").filter({ visible: true });
    await list.getByRole("option", { name: match, disabled: false }).click();
    return match.test((await field.innerText()).trim());
  }
  if (tag === "SELECT") {
    // Prefer displayed labels: some sites encode January as zero.
    const option = field.locator("option:enabled").filter({ hasText: match });
    if (await option.count() !== 1) return false;
    await field.selectOption({ label: await option.evaluate(el => (el as HTMLOptionElement).label) });
    return match.test((await field.locator("option:checked").innerText()).trim());
  }
  await field.fill(pad(value));
  return Number(await field.inputValue()) === value && await field.evaluate(el => el.matches(":valid"));
}

async function empty(field: Locator) {
  return field.evaluate(el => {
    if (el instanceof HTMLSelectElement || el instanceof HTMLInputElement) return !el.value;
    return el.hasAttribute("data-placeholder") || /^(?:select )?(?:year|month|day)$/i.test(el.textContent?.trim() ?? "");
  });
}

// Only consider birthday-labelled fields within the signup credential form.
// Standalone date fields, unrelated month selectors and sign-in forms are out of scope.
export async function fillBirthday(form: Locator, date: Birthday) {
  const group = form.getByRole("group", { name: birthday });
  const single = form.locator("input:is([type=date],[type=text],[type=tel],:not([type]))")
    .and(form.locator('[autocomplete~="bday"], [name="dob" i], [name="birthday" i], [name="birthdate" i], [name="birth_date" i], [name="date_of_birth" i]')
      .or(form.getByLabel(birthday)).or(group.locator('input[type="date"]')))
    .filter({ visible: true });
  const split = parts.map(part => component(form, group, part));
  const counts = await Promise.all([single, ...split].map(field => field.count()));
  if (!counts.some(Boolean)) return "none";
  const isSingle = counts[0] === 1 && counts.slice(1).every(n => n === 0);
  const isSplit = counts[0] === 0 && counts.slice(1).every(n => n === 1);
  if (!isSingle && !isSplit) return "unsupported";

  const fields = isSingle ? [single] : split;
  const blank = await Promise.all(fields.map(empty));
  if (!blank.some(Boolean)) return "none";
  if (!blank.every(Boolean)) return "unsupported";
  if (privateDetail.test(await form.innerText())) return "private";
  const hints = await Promise.all(fields.map(field => field.evaluate(el => [
    el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("placeholder"),
    ...(el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean)
      .map(id => document.getElementById(id)?.textContent),
  ].join(" "))));
  if (hints.some(hint => privateDetail.test(hint))) return "private";

  if (isSingle) {
    const { year, month, day } = date;
    const format = await single.evaluate(el => {
      const input = el as HTMLInputElement;
      return input.type === "date" ? "YYYY-MM-DD" : input.placeholder.toUpperCase().replace(/\s/g, "");
    });
    if (!/^(?:YYYY-MM-DD|YYYY\/MM\/DD|MM\/DD\/YYYY|DD\/MM\/YYYY|DD-MM-YYYY|MM-DD-YYYY|DD\.MM\.YYYY)$/.test(format))
      return "unsupported";
    const value = format.replace("YYYY", String(year)).replace("MM", pad(month)).replace("DD", pad(day));
    await single.fill(value);
    return await single.inputValue() === value && await single.evaluate(el => el.matches(":valid"))
      ? "filled" : "unsupported";
  }
  // Resolve the year and month before the day so leap-day options exist.
  for (const [index, part] of parts.entries()) {
    if (!await selectPart(split[index], part, date[part])) return "unsupported";
  }
  return "filled";
}
