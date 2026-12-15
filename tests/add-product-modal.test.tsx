// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddProductModal } from '../src/components/AddProductModal.tsx';

// React 19 act() environment flag for jsdom renders.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  container?.remove();
  container = null;
});

function renderModal(isOpen: boolean) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => {
    root?.render(
      <AddProductModal
        isOpen={isOpen}
        editingProduct={null}
        onClose={vi.fn()}
        onSave={vi.fn(async () => {})}
      />
    );
  });
  return container;
}

describe('AddProductModal', () => {
  it("s'ouvre après un premier rendu fermé, sans caméra", () => {
    // Regression: hooks declared after the `if (!isOpen) return null`
    // early return made React throw "Rendered more hooks than during
    // the previous render" as soon as the modal opened, which the
    // ErrorBoundary turned into a full-screen crash in production.
    const closed = renderModal(false);
    expect(closed.textContent).not.toContain('Ajouter un produit');

    const opened = renderModal(true);
    expect(opened.textContent).toContain('Ajouter un produit');
    expect(opened.textContent).toContain('Remplissage rapide par caméra');
    expect(opened.querySelector('#product-name')).not.toBeNull();
  });

  it('se referme puis se rouvre sans erreur', () => {
    renderModal(false);
    expect(renderModal(true).textContent).toContain('Ajouter un produit');
    expect(renderModal(false).textContent).not.toContain('Ajouter un produit');
    expect(renderModal(true).textContent).toContain('Ajouter un produit');
  });
});
