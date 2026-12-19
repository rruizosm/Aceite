import { act } from 'react';
import { createRoot } from 'react-dom/client';

// React real para efectos, actualizaciones agrupadas y cierres. Los controles
// nativos solo capturan las propiedades recibidas y no renderizan nodos DOM.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.window = { addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} };
globalThis.document = window.document = { nodeType: 9, addEventListener() {}, defaultView: window };

export function screenRoot(t) {
  const root = createRoot({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', ownerDocument: document, addEventListener() {} });
  t.after(() => act(async () => root.unmount()));
  return root;
}
