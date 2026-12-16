import { describe, expect, it, vi } from "vite-plus/test";

import { SESSION_PAGE } from "../../loop/handlers/sessionPaging";
import { advanceSessionList } from "./SessionListEnd";

const run = (hidden: number, paging: Partial<{ hasMore: boolean; loading: boolean }> = {}) => {
  const reveal = vi.fn();
  const loadMore = vi.fn();
  advanceSessionList({
    hidden,
    reveal,
    paging: { hasMore: paging.hasMore ?? true, loading: paging.loading ?? false, loadMore },
  });
  return { revealed: reveal.mock.calls.length, fetched: loadMore.mock.calls.length };
};

describe("the end of a sidebar's session list", () => {
  it("only reveals while plenty is still held back", () => {
    expect(run(SESSION_PAGE * 2)).toEqual({ revealed: 1, fetched: 0 });
  });

  it("fetches the next page BEFORE the held rows run out, in the same moment it reveals", () => {
    expect(run(10)).toEqual({ revealed: 1, fetched: 1 });
  });

  it("fetches when nothing is held", () => {
    expect(run(0)).toEqual({ revealed: 0, fetched: 1 });
  });

  it("never asks twice while a page is on its way, or past the last page", () => {
    expect(run(5, { loading: true })).toEqual({ revealed: 1, fetched: 0 });
    expect(run(5, { hasMore: false })).toEqual({ revealed: 1, fetched: 0 });
  });
});
