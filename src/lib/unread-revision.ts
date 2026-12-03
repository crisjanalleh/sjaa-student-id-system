export function createUnreadRevision() {
  let revision = 0;
  return {
    begin: () => ++revision,
    snapshot: () => revision,
    isCurrent: (candidate: number) => candidate === revision,
    finish: (candidate: number) => {
      if (candidate !== revision) return false;
      revision++;
      return true;
    },
  };
}
