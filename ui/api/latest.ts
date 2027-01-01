/**
 * Keeps a slow old reply from replacing a newer one. Call it once to get
 * `start`; each start() marks a new request and gives back a check that stays
 * true until the next start().
 */
export function latestOnly(): () => () => boolean {
  let newest = 0;
  return () => {
    const mine = ++newest;
    return () => mine === newest;
  };
}
