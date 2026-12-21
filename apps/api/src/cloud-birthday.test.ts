import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { fillBirthday, profileBirthday } from "./cloud-birthday";

test("profile birthdays include 1990–2005 and use the selected month's actual length", () => {
  expect(profileBirthday(min => min)).toEqual({ year: 1990, month: 1, day: 1 });
  expect(profileBirthday((_, max) => max - 1)).toEqual({ year: 2005, month: 12, day: 31 });
  for (const year of [2000, 2001]) {
    const draws = [year, 2];
    expect(profileBirthday((_, max) => draws.shift() ?? max - 1))
      .toEqual({ year, month: 2, day: year === 2000 ? 29 : 28 });
  }
});

test.skipIf(!process.env.CHROMIUM_PATH)("Cloud handles birthday widgets without overwriting personal or unrelated fields", async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(2000);
    const form = page.locator("form");
    const date = { year: 2000, month: 2, day: 29 };
    const fill = () => fillBirthday(form, date);
    await page.setContent('<form>Password must be at least 8 characters<input type=date autocomplete=bday><input type=date name=start></form>');
    expect(await fill()).toBe("filled");
    expect(await form.locator("[autocomplete=bday]").inputValue()).toBe("2000-02-29");
    expect(await form.locator("[name=start]").inputValue()).toBe("");
    expect(await fill()).toBe("none");
    await form.locator("[autocomplete=bday]").fill("");
    expect(await fill()).toBe("filled");
    expect(await form.locator("[autocomplete=bday]").inputValue()).toBe("2000-02-29");

    for (const [format, expected] of [["DD/MM/YYYY", "29/02/2000"], ["MM/DD/YYYY", "02/29/2000"]]) {
      await page.setContent('<form><label>Date of birth<input placeholder="' + format + '"></label></form>');
      expect(await fill()).toBe("filled");
      expect(await form.locator("input").inputValue()).toBe(expected);
    }
    await page.setContent(`<form>
      <select autocomplete=bday-month><option value="">Month</option>
        <option value=1>February</option><option value=2>March</option></select>
      <input name="birthDate.day" type=number><input name="birth_year">
      </form>`);
    expect(await fill()).toBe("filled");
    expect(await form.locator("select").inputValue()).toBe("1");
    expect(await form.locator("input").first().inputValue()).toBe("29");
    expect(await form.locator("input").last().inputValue()).toBe("2000");

    await page.setContent('<form><input name=dob type=date value="1999-01-01"></form>');
    expect(await fill()).toBe("none");
    expect(await form.locator("input").inputValue()).toBe("1999-01-01");
    await page.setContent('<form><input name=year><input name=month><input name=day></form>');
    expect(await fill()).toBe("none");
    for (const reason of ["Verify your age", "Use your real birthday", "Account recovery", "Confirm identity"]) {
      await page.setContent('<form>' + reason + '<input name=dob type=date required></form>');
      expect(await fill()).toBe("private");
      expect(await form.locator("input").inputValue()).toBe("");
    }
    await page.setContent('<p id=hint>Check your age</p><form><input name=dob type=date aria-describedby=hint></form>');
    expect(await fill()).toBe("private");
    await page.setContent('<form><input name=dob type=date max="1999-12-31"></form>');
    expect(await fill()).toBe("unsupported");
    await page.setContent('<form><input name=birth_year value=1999><input name=birth_month><input name=birth_day></form>');
    expect(await fill()).toBe("unsupported");
    expect(await form.locator("[name=birth_month]").inputValue()).toBe("");
  } finally {
    await browser.close();
  }
}, 15000);
