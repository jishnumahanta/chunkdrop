// Removes the staging box and any upload input that click mode added to the page.
// The site keeps its own copy of the File, so run this once the site shows the video.
async function bvuCleanup() {
  const box = document.getElementById("bvu-staging");
  box?.remove();
  const attached = new Set([...(window.__bvuAttached || []), ...document.querySelectorAll("[data-bvu-attached]")]);
  // Emptied too, so an input the site keeps for next time is detached again, as it was.
  attached.forEach((el) => { el.remove(); el.replaceChildren(); });
  try { delete window.__bvuFile; delete window.__bvuAttached; } catch (_) {}
  return { removed: !!box, attachedInputsRemoved: attached.size };
}
