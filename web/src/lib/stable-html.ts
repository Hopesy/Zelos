import type { ObjectDirective } from 'vue';

// Input must already be sanitized. Parse off-screen, then retain live nodes so
// streaming text does not recreate the paragraph, selection or scroll container.
export function patchSanitizedHtml(target: Element, html: string) {
  const template = target.ownerDocument.createElement('template');
  template.innerHTML = html;
  patchChildren(target, template.content);
}

function patchChildren(target: Node, next: Node) {
  let current = target.firstChild;
  for (const wanted of Array.from(next.childNodes)) {
    if (!current) { target.appendChild(wanted); continue; }
    const following = current.nextSibling;
    if (current.nodeType !== wanted.nodeType || current.nodeName !== wanted.nodeName) target.replaceChild(wanted, current);
    else if (!current.isEqualNode(wanted)) {
      if (current.nodeType === 3) {
        const text = current as Text, before = text.data, after = wanted.nodeValue || '';
        let start = 0, end = 0;
        while (start < before.length && start < after.length && before[start] === after[start]) start++;
        while (end < before.length - start && end < after.length - start && before[before.length - end - 1] === after[after.length - end - 1]) end++;
        // replaceData keeps selection offsets in the unchanged prefix intact.
        text.replaceData(start, before.length - start - end, after.slice(start, after.length - end));
      } else if (current.nodeType === 1) {
        const element = current as Element, source = wanted as Element;
        const copyControl = element.hasAttribute('data-nested-code') && source.hasAttribute('data-nested-code');
        for (const attr of Array.from(element.attributes)) if (!source.hasAttribute(attr.name) && !(copyControl && attr.name === 'aria-label')) element.removeAttribute(attr.name);
        for (const attr of Array.from(source.attributes)) if (!(copyControl && attr.name === 'aria-label') && element.getAttribute(attr.name) !== attr.value) element.setAttribute(attr.name, attr.value);
        if (!copyControl) patchChildren(element, source);
      } else current.nodeValue = wanted.nodeValue;
    }
    current = following;
  }
  while (current) { const following = current.nextSibling;target.removeChild(current);current = following; }
}

export const vStableHtml: ObjectDirective<Element, string> = {
  beforeMount: (element, binding) => patchSanitizedHtml(element, binding.value),
  updated: (element, binding) => { if (binding.value !== binding.oldValue) patchSanitizedHtml(element, binding.value); },
};
