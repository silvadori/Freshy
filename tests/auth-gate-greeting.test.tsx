// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthLoadingScreen, SignInScreen } from '../src/components/SignInScreen.tsx';
import { firstNameFromUser, greetingFor } from '../src/lib/greeting.ts';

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

function render(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(node);
  });
  return container;
}

describe('prénom et salutation', () => {
  it('prend le premier mot du displayName Google', () => {
    expect(firstNameFromUser({ displayName: 'Younes Adil', email: 'x@y.z' })).toBe('Younes');
  });

  it('retombe sur la partie e-mail avant le @ sans displayName', () => {
    expect(firstNameFromUser({ displayName: null, email: 'adilyounes1@gmail.com' })).toBe(
      'adilyounes1'
    );
    expect(firstNameFromUser({ displayName: '  ', email: 'younes@example.com' })).toBe('younes');
  });

  it('renvoie une chaîne vide sans utilisateur', () => {
    expect(firstNameFromUser(null)).toBe('');
    expect(firstNameFromUser(undefined)).toBe('');
    expect(firstNameFromUser({})).toBe('');
  });

  it('affiche Bonjour Younes le jour et Bonsoir Younes le soir', () => {
    expect(greetingFor('Younes', new Date(2026, 11, 15, 10, 0))).toBe('Bonjour Younes');
    expect(greetingFor('Younes', new Date(2026, 11, 15, 20, 0))).toBe('Bonsoir Younes');
    expect(greetingFor('', new Date(2026, 11, 15, 10, 0))).toBe('Bonjour');
  });
});

describe('garde d’authentification', () => {
  it('sans connexion, seul l’écran de connexion est affiché', () => {
    const el = render(<SignInScreen errorBanner={null} onSignIn={async () => {}} />);
    expect(el.textContent).toContain('Connectez-vous pour continuer');
    expect(el.textContent).toContain('nécessite un compte Google');
    expect(el.textContent).toContain('Connexion Google');
    // Aucun écran de l'application n'est accessible.
    expect(el.textContent).not.toContain('Ajouter un produit');
    expect(el.textContent).not.toContain('Mes produits');
    expect(el.textContent).not.toContain('invité');
  });

  it('le bouton déclenche la connexion Google une seule fois', async () => {
    const onSignIn = vi.fn(async () => {});
    const el = render(<SignInScreen errorBanner={null} onSignIn={onSignIn} />);
    const button = el.querySelector('button');
    expect(button).not.toBeNull();
    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('affiche l’erreur de connexion quand elle existe', () => {
    const el = render(
      <SignInScreen errorBanner="Domaine non autorisé." onSignIn={async () => {}} />
    );
    expect(el.textContent).toContain('Domaine non autorisé.');
  });

  it('pendant la restauration de session, écran d’attente sans écran de connexion', () => {
    const el = render(<AuthLoadingScreen />);
    expect(el.textContent).toContain('Chargement de Freshy');
    expect(el.textContent).not.toContain('Connexion Google');
  });
});
