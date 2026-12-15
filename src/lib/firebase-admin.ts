import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-config.json' with { type: 'json' };

// Le projectId vient de la configuration web publique du projet dédié
// freshy-23162. verifyIdToken contrôle alors l'audience (aud = projectId)
// et l'émetteur (iss = securetoken.google.com/<projectId>) des jetons de
// ce projet, avec les certificats publics Google : aucune clé de service
// n'est nécessaire pour la seule vérification de jetons.
const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
    });

export const adminAuth = getAuth(adminApp);
