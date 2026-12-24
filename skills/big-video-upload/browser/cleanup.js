// big-video-upload: CLEANUP step. Removes the staging box once the site shows
// its own preview of the video. The site keeps its own copy of the File.
await (async () => {
  const box = document.getElementById("bvu-staging");
  const had = !!box;
  box?.remove();
  try { delete window.__bvuFile; } catch (_) {}
  return { removed: had };
})();
