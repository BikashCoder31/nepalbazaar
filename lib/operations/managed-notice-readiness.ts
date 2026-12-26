// Clearance and activation notices can be checked together on the first request.
// Wait for one import to finish before either uses the module. A static import
// here would loop back through the notice catalogue. Never share seller results.
let loading: Promise<typeof import('../managed-commerce/live-readiness')> | undefined;

export function managedNoticeReadiness() {
  return loading ??= import('../managed-commerce/live-readiness').finally(() => {
    loading = undefined;
  });
}
