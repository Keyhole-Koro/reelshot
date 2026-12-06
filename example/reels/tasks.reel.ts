import { defineReel } from "@keyhole-koro/reelshot";

export default defineReel({
  id: "tasks",
  title: "Adding a task",
  async run(r) {
    await r.goto("/");
    await r.say("A small task list");
    await r.chapter("Add a task");
    await r.click("#name");
    await r.type("Record the demo");
    await r.click("text=Add");
    await r.say("The new task is at the bottom of the list");
    await r.chapter("Set the priority");
    const range = r.page.locator("#volume");
    await r.drag(await r.point(range, { x: 0.15 }), await r.point(range, { x: 0.85 }), { label: "priority slider", hold: 300 });
    await r.say("Dragging the slider raises the priority");
    await r.chapter("Inside a frame");
    if (r.viewport.hasTouch) await r.tap(r.frame("#help").locator("#ok"));
    else await r.click(r.frame("#help").locator("#ok"));
    await r.say("Steps work inside frames too");
  },
});
