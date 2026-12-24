const { app } = require("@azure/functions");
const store = require("../lib/store");
const { guardedTimer } = require("../lib/guard");

// Daily clean-up: signups that were never confirmed are erased after 30 days, and old throttle counters are dropped.
app.timer("housekeeping", {
  schedule: "0 0 3 * * *",
  handler: guardedTimer("Daily clean-up of unconfirmed signups", async (_timer, context) => {
    const removed = await store.purgeStale(30);
    context.log(`Housekeeping removed ${removed.pending} unconfirmed signups and ${removed.counters} counters.`);
  }),
});
