// Point t256 links at the chosen viewer. Nothing is fetched or persisted.
import { hasScheme } from '../../web/protocol-handler.mjs';
import { collectRoots, frameDocument, isFrame, skippedFrames, startWatch, stopWatch, watchChanges } from './changes.mjs';
import { checkViewer, viewerUrl } from './viewer.mjs';

const isIdentifier = element => hasScheme(element.getAttribute('href')?.trim() ?? '');

function adaptAnchor(element, destination) {
  if (!isIdentifier(element)) return false;
  element.href = viewerUrl(destination, element.getAttribute('href').trim());
  element.relList.add('noopener', 'noreferrer');
  return true;
}

/** Adapt the links in the page now. */
export function adaptLinks(destination) {
  checkViewer(destination);
  const failures = new Set(); let adapted = 0, inaccessibleFrames = 0;
  for (const root of collectRoots(document, () => { inaccessibleFrames++; })) {
    for (const element of root.querySelectorAll('a[href]')) {
      try { if (adaptAnchor(element, destination)) adapted++; }
      catch (error) { failures.add(error.message); }
    }
  }
  if (inaccessibleFrames) failures.add(skippedFrames(inaccessibleFrames));
  return { adapted, ...(inaccessibleFrames && { inaccessibleFrames }), ...(failures.size && { error: [...failures].join('\n') }) };
}

export const stopLinks = () => stopWatch('links');

/** Adapt the links in the page, and new or changed ones until stopped or the page is left. */
export function watchLinks(destination) {
  checkViewer(destination);
  stopLinks();
  let walker, adapted = 0, invalid = 0, inaccessibleFrames = 0, lastError;
  const visit = node => {
    if (node.shadowRoot && changes.observe(node.shadowRoot)) changes.enqueue(node.shadowRoot);
    if (isFrame(node)) {
      const inner = frameDocument(node);
      if (!inner) lastError = skippedFrames(++inaccessibleFrames);
      else if (changes.observe(inner)) changes.enqueue(inner);
    }
    if (node.tagName !== 'A') return;
    try { if (adaptAnchor(node, destination)) adapted++; }
    catch (error) { invalid++; lastError = error.message; }
  };
  const process = () => {
    // Yield between bounded batches, including on pages with large new subtrees.
    for (let budget = 250; budget > 0 && !changes.stopped; budget--) {
      if (!walker) {
        const root = changes.take();
        if (!root) break;
        walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      }
      const node = walker.currentNode;
      if (walker.root.isConnected && node.isConnected) visit(node);
      if (!walker.root.isConnected || !walker.nextNode()) walker = undefined;
    }
    if (walker || changes.waiting) changes.schedule();
  };
  const summary = () => ({ watching: !changes.stopped, viewer: destination, adapted, invalid, ...(inaccessibleFrames && { inaccessibleFrames }), ...(lastError && { error: lastError }) });
  // Our own rewritten links and later ordinary HTTP(S) page edits do not matter.
  const changes = watchChanges({ attributes: ['href'], matters: isIdentifier, process, onLeave: stopLinks });
  startWatch('links', { summary, stop: changes.stop });
  changes.observe(document);
  changes.enqueue(document);
  return summary();
}
