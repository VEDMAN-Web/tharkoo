export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const sharp = (await import("sharp")).default;
  sharp.concurrency(1);
  sharp.cache({ memory: 16, files: 0, items: 8 });
  // H25.6: load the place list once at start, so the first visitor after a restart does not wait for it.
  if (process.env.MONGODB_URI) {
    setTimeout(() => {
      void import("@/server/locations/service")
        .then((service) => service.loadLocations())
        .catch((error: unknown) => console.error("locations warm-up failed", error instanceof Error ? error.message : error));
    }, 1000);
  }
}
