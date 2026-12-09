/**
 * Runs at most `max` pieces of work at a time; the rest wait their turn in
 * the order they were asked for.
 *
 * For a batch of photos: twenty uploads and twenty calls to the vision model
 * fired at once would fight over a phone's connection and can trip the
 * model's rate limit, while one at a time wastes the wait.
 */
export function limiter(max: number) {
  let active = 0;
  const waiting: Array<() => void> = [];
  const next = () => {
    if (active >= max) return;
    const run = waiting.shift();
    if (!run) return;
    active += 1;
    run();
  };
  return <T>(work: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      waiting.push(() => {
        // `work` may throw before it returns a promise; that is a failure of
        // this one job, never of the queue.
        let job: Promise<T>;
        try {
          job = work();
        } catch (error) {
          job = Promise.reject(error);
        }
        job.then(resolve, reject).finally(() => {
          active -= 1;
          next();
        });
      });
      next();
    });
}
