// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfileInstallSection } from '../src/components/PWAInstallButton.tsx';
import { etatBoutonInstallation } from '../src/lib/pwa-install.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const etatHook = vi.hoisted(() => ({
  isInstallable: false,
  isInstalled: false,
  isIOS: false,
  isMobile: false,
  shouldShowBanner: false,
  install: vi.fn(async () => true),
  dismiss: vi.fn(),
}));

vi.mock('../src/hooks/usePWAInstall.ts', () => ({
  usePWAInstall: () => etatHook,
  useOnlineStatus: () => true,
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  etatHook.isInstallable = false;
  etatHook.isInstalled = false;
  etatHook.isIOS = false;
  etatHook.install.mockClear();
  etatHook.install.mockResolvedValue(true);
});

function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<ProfileInstallSection />);
  });
  return container;
}

function bouton(el: HTMLElement, texte: string): HTMLButtonElement {
  const trouve = [...el.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(texte)
  );
  if (!trouve) throw new Error(`Bouton introuvable : ${texte}`);
  return trouve;
}

describe('état du bouton installer dans le Profil', () => {
  it('priorise déjà installée, puis invite native, puis iOS', () => {
    expect(
      etatBoutonInstallation({ installee: true, ios: true, inviteNativeDisponible: true })
    ).toBe('installee');
    expect(
      etatBoutonInstallation({ installee: false, ios: false, inviteNativeDisponible: true })
    ).toBe('native');
    expect(
      etatBoutonInstallation({ installee: false, ios: true, inviteNativeDisponible: false })
    ).toBe('ios');
    expect(
      etatBoutonInstallation({ installee: false, ios: false, inviteNativeDisponible: false })
    ).toBe('indisponible');
  });
});

describe('section Installer l’application du Profil', () => {
  it('déclenche l’invite native sur Android et Chrome', async () => {
    etatHook.isInstallable = true;
    const el = render();
    expect(el.textContent).toContain('Installer l’application');
    await act(async () => {
      bouton(el, 'Installer l’application').click();
    });
    expect(etatHook.install).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain('Installation acceptée');
  });

  it('affiche les étapes Partager puis Sur l’écran d’accueil sur iOS', () => {
    etatHook.isIOS = true;
    const el = render();
    act(() => {
      bouton(el, 'Installer l’application').click();
    });
    expect(el.textContent).toContain('Partager');
    expect(el.textContent).toContain('Sur l’écran d’accueil');
    expect(etatHook.install).not.toHaveBeenCalled();
  });

  it('affiche Application déjà installée avec bouton désactivé', () => {
    etatHook.isInstalled = true;
    const el = render();
    const btn = bouton(el, 'Application déjà installée');
    expect(btn.disabled).toBe(true);
  });

  it('explique clairement si le navigateur ne propose pas encore l’installation', () => {
    const el = render();
    act(() => {
      bouton(el, 'Installer l’application').click();
    });
    expect(el.textContent).toContain('ne propose pas encore l’installation');
    expect(el.textContent).toContain('déjà installée');
  });
});
