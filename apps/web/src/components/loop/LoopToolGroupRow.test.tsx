import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { LoopToolGroupRow } from "./LoopToolGroupRow";

const markup = (
  props: Partial<{ working: boolean; counts: string; failed: number; running: boolean }> = {},
) =>
  renderToStaticMarkup(
    <LoopToolGroupRow
      clocks={[{ start: 1_000, end: 19_000 }]}
      counts={props.counts ?? "2 thoughts, 3 files"}
      failed={props.failed ?? 0}
      shown={props.running ? <div>bash sleep 2</div> : undefined}
      working={props.working ?? false}
    >
      <div>src/app.ts</div>
    </LoopToolGroupRow>,
  );

describe("a folded run of work", () => {
  it("reads as how long it took and what it held", () => {
    const html = markup();
    expect(html).toContain("Worked for 18s");
    expect(html).toContain(" · 2 thoughts, 3 files");
    expect(html).toContain('aria-expanded="false"');
  });

  it("says Working, with a moving title, while the turn is on it", () => {
    const html = markup({ working: true });
    expect(html).toContain("Working for");
    expect(html).toContain("loop-gen-shimmer");
  });

  it("hides the steps until the header is opened", () => {
    expect(markup()).not.toContain("src/app.ts");
  });

  it("keeps the step running right now on screen under a closed header", () => {
    const html = markup({ working: true, running: true });
    expect(html).toContain("bash sleep 2");
    expect(html).not.toContain("src/app.ts");
  });

  it("reports a failure it is hiding, so folding cannot lose bad news", () => {
    const html = markup({ failed: 1 });
    expect(html).toContain("1 failed");
    expect(html).toContain("text-destructive");
  });
});
