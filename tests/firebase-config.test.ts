import { describe, expect, it } from 'vitest';
import firebaseConfig from '../firebase-config.json';

describe('configuration Firebase dédiée Freshy', () => {
  it('pointe sur le projet freshy-23162, pas sur l’ancien projet partagé', () => {
    expect(firebaseConfig.projectId).toBe('freshy-23162');
    expect(firebaseConfig.authDomain).toBe('freshy-23162.firebaseapp.com');
    expect(firebaseConfig.storageBucket).toBe(
      'freshy-23162.firebasestorage.app'
    );
    expect(firebaseConfig.messagingSenderId).toBe('366181535663');
    expect(firebaseConfig.appId).toBe(
      '1:366181535663:web:165152cfa45cef4c42695a'
    );
  });

  it('utilise la base Firestore (default), sans base nommée', () => {
    expect(firebaseConfig).not.toHaveProperty('firestoreDatabaseId');
  });
});
