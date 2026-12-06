import { defineConfig } from "@keyhole-koro/reelshot";

export default defineConfig({
  start: { command: "node serve.ts 4180", url: "http://localhost:4180/" },
  baseUrl: "http://localhost:4180",
});
