/**
 * The end of a sidebar's session list, which keeps a page of sessions FETCHED
 * ahead of the rows it shows.
 *
 * A sidebar pages twice: it reveals rows it already holds, and when those run
 * out it asks the host for more (useSessionPaging). Fetching only once the
 * held rows had run out meant the user reached the end first — "Loading…",
 * then a jump as a page landed. So whenever the end comes near, the next held
 * rows are revealed AND, if fewer than a page stay held back, the next page is
 * fetched in the same moment; and the end is noticed well before it is seen.
 */
import { SESSION_PAGE } from "../../loop/handlers/sessionPaging";
import { LoadMoreSentinel } from "./LoadMoreSentinel";

/** Rows the sidebar keeps fetched beyond what it shows. */
const PREFETCH_AHEAD = SESSION_PAGE;
/** How far below the visible list the end is noticed, in px — several screens of rows. */
const PREFETCH_MARGIN_PX = 800;

export interface SessionListPaging {
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly loadMore: () => void;
}

/** What to do as the end nears: reveal held rows, and fetch when the held-back buffer runs low. */
export function advanceSessionList(input: {
  readonly hidden: number;
  readonly reveal: () => void;
  readonly paging: SessionListPaging;
}): void {
  if (input.hidden > 0) input.reveal();
  if (input.hidden <= PREFETCH_AHEAD && input.paging.hasMore && !input.paging.loading) {
    input.paging.loadMore();
  }
}

export function SessionListEnd(props: {
  /** Rows held but not shown yet. */
  readonly hidden: number;
  /** Rows shown now; a change re-arms the end. */
  readonly shown: number;
  readonly reveal: () => void;
  readonly paging: SessionListPaging;
}) {
  const { hidden, shown, reveal, paging } = props;
  if (hidden === 0 && !paging.hasMore && !paging.loading) return null;
  return (
    <LoadMoreSentinel
      itemCount={shown}
      // Only worth saying when the user has outrun everything held.
      loading={paging.loading && hidden === 0}
      margin={PREFETCH_MARGIN_PX}
      onVisible={() => advanceSessionList({ hidden, reveal, paging })}
    />
  );
}
