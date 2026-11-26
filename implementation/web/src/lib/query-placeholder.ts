/** Keep the last page visible during pagination only within the same list scope. */
export function keepPreviousInScope(scope: readonly (string | number)[]) {
  return <T>(previous: T | undefined, query?: { queryKey: readonly unknown[] }): T | undefined =>
    query && scope.every((part, index) => query.queryKey[index] === part) ? previous : undefined;
}
