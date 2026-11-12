// Setările pentru teste. Se importă PRIMUL în scripturile de test,
// înaintea codului proiectului, ca setările să fie gata când se încarcă config.ts.
export const TEST_SECRET = "x".repeat(40);
process.env.DATABASE_URL = ""; // testele nu scriu în baza reală
process.env.CLAUDE_FAKE = "true";
process.env.CRISP_WEBSITE_ID = "site-test";
process.env.CRISP_WEBHOOK_SECRET = TEST_SECRET;