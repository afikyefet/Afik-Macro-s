/**
 * jsdom does no layout, so getClientRects() is always empty and every field would look
 * invisible to the autofill visibility check. Treat elements as visible unless they (or an
 * ancestor) are hidden via the `hidden` attribute or inline display:none.
 */
Element.prototype.getClientRects = function (this: Element) {
  for (let node: Element | null = this; node; node = node.parentElement) {
    if (node.hasAttribute("hidden")) return [] as unknown as DOMRectList;
    if (node instanceof HTMLElement && node.style.display === "none") return [] as unknown as DOMRectList;
  }
  return [new DOMRect(0, 0, 100, 20)] as unknown as DOMRectList;
};
