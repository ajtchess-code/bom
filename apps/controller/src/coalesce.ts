/**
 * Runs a job without ever overlapping itself. Calls made while it is running
 * share one further run, so work that arrived midway is still picked up.
 */
export function coalesce<T>(run: () => Promise<T>): () => Promise<T> {
  let active: Promise<T> | null = null;
  let again = false;
  return () => {
    if (active) {
      again = true;
      return active;
    }
    active = (async () => {
      try {
        let result: T;
        do {
          again = false;
          result = await run();
        } while (again);
        return result;
      } finally {
        active = null;
      }
    })();
    return active;
  };
}
