import { defineConfig } from "vitest/config";
import sharp from "sharp";

export default defineConfig({
  test: { include: ["server/**/*.test.ts"] },
  plugins: [
    {
      name: "viso-hero-webp",
      apply: "build",
      async buildStart() {
        this.emitFile({
          type: "asset",
          fileName: "hero.webp",
          source: await sharp("public/hero.png")
            .webp({ quality: 90 })
            .toBuffer(),
        });
      },
    },
  ],
});
