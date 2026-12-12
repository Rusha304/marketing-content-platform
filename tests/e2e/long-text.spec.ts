import { expect, test } from "@playwright/test";
import { ready, serviceClient, signUp, uniqueEmail, workspaceId } from "./helpers";

test.describe.configure({ timeout: 90_000 });

// Long text pasted with many line breaks: the browser counts each break as one
// character, the form sends it as two. Close to the limit, it must still save.
const objectiveDetails = [
  "Launch the new Glow Serum for the holidays.",
  "Grow online sales before Christmas.",
  "Bring back last year's customers.",
  "Push the gift sets for her.",
  "Win new buyers aged 25 to 40.",
  "Sell out the 30ml size first.",
  "Promote the free gift wrap.",
  "Get people into our two stores.",
  "Collect more email sign-ups.",
  "Show real results, not hype.",
  "Keep the tone warm and clean.",
  "Highlight vegan ingredients.",
  "Suits all skin types.",
  "Point to our reviews.",
  "Make the deal feel limited.",
  "No medical claims.",
  "Use our brand pinks.",
].join("\n");

const keyMessage = [
  "Glow Serum is back for the holidays.",
  "Lightweight, fast to absorb.",
  "Vitamin C and hyaluronic acid.",
  "Vegan and cruelty free.",
  "Suits every skin type.",
  "Visible glow in 7 days.",
  "Perfect gift for her.",
  "Or a treat for yourself.",
  "Free gift wrap on every order.",
  "Ships in 2 working days.",
  "Order online or in store.",
  "Two stores in Seattle.",
  "Open 7 days a week.",
  "Questions? Ask our team.",
  "Limited stock this season.",
  "Shop before it sells out.",
  "Glow into the new year.",
  "From the team at Glow Lab.",
  "Happy holidays!",
].join("\n");

const offer = [
  "20% off the Glow Serum 30ml.",
  "Normally $48, now $38.40.",
  "Runs Dec 12 to Dec 24, 2026.",
  "Online and in both stores.",
  "Free gift wrap on every order.",
  "Free shipping over $50.",
  "One discount per customer.",
  "Not valid with other offers.",
  "Gift sets also 15% off.",
  "Gift sets normally $72.",
  "Now $61.20 while stock lasts.",
  "Returns within 30 days.",
  "Unopened products only.",
  "Store hours 9am to 7pm.",
  "Sundays 10am to 5pm.",
  "Use code GLOW20 online.",
  "No code needed in store.",
  "Offer ends at midnight PT.",
  "While stocks last.",
].join("\n");

test("long text with line breaks saves as typed, and a failed send names the field and keeps every box", async ({ page }) => {
  // The texts are what the bug report pasted: lengths as the browser counts them.
  expect([objectiveDetails.length, keyMessage.length, offer.length]).toEqual([490, 484, 487]);

  await signUp(page, uniqueEmail("long-text"));
  await expect(page).toHaveURL(/\/dashboard$/);
  const ws = workspaceId(page);
  await page.goto(`/${ws}/campaigns/new`);
  await ready(page);

  // Only spaces in the name: the browser lets it through, the server does not.
  await page.getByLabel("Campaign name").fill("   ");
  await page.getByLabel("Audience").fill("Women aged 25 to 40 in Seattle");
  await page.getByLabel("More about the objective (optional)").fill(objectiveDetails);
  await page.getByLabel("Link (optional)").fill("https://glowlab.example.test/serum");
  await page.getByLabel("Key message (optional)").fill(keyMessage);
  await page.getByLabel("Or type the offer").fill(offer);
  // Choices the form leaves to the browser must survive a failed send too.
  await page.getByRole("checkbox", { name: "LinkedIn" }).uncheck();
  await page.getByRole("radio", { name: /^Promotional/ }).check();
  await page.getByLabel("Tone").selectOption("warm");

  // The counters count what will be saved.
  // The counters count what will be saved: the offer (with the files, first), the objective, the key message.
  await expect(page.getByTestId("character-count")).toHaveText(["487 / 500", "490 / 500", "484 / 500"]);

  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page.getByTestId("campaign-form-error")).toHaveText("Campaign name is required.");
  const name = page.getByLabel("Campaign name");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toBeFocused();
  // Nothing typed is lost.
  await expect(page.getByLabel("Or type the offer")).toHaveValue(offer);
  await expect(page.getByLabel("Link (optional)")).toHaveValue("https://glowlab.example.test/serum");
  await expect(page.getByLabel("Key message (optional)")).toHaveValue(keyMessage);
  await expect(page.getByLabel("More about the objective (optional)")).toHaveValue(objectiveDetails);
  await expect(page.getByRole("checkbox", { name: "LinkedIn" })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Instagram" })).toBeChecked();
  await expect(page.getByRole("radio", { name: /^Promotional/ })).toBeChecked();
  await expect(page.getByLabel("Tone")).toHaveValue("warm");

  await name.fill("Glow Serum holidays");
  await page.getByRole("button", { name: "Write the posts" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const campaign = page.url().split("/").pop()!;

  // Saved with single line breaks, as typed.
  const { data } = await serviceClient().from("campaigns").select("objective_details, key_message, channels, tone").eq("id", campaign).single();
  expect(data?.objective_details).toBe(objectiveDetails);
  expect(data?.key_message).toBe(keyMessage);
  expect(data?.channels).not.toContain("linkedin");
  expect(data?.tone).toBe("warm");
});
