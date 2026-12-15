import { extractExpirationFromText, type ExtractedExpiration } from './scan-utils.ts';

export interface OcrDateResult {
  text: string;
  expiration: ExtractedExpiration | null;
}

/**
 * Lit le texte d'une photo d'étiquette avec Tesseract, chargé en import
 * dynamique pour ne pas alourdir le démarrage. L'image reste dans le
 * navigateur, elle n'est envoyée à aucun serveur.
 */
export async function readExpirationDateFromImage(
  image: Blob,
  onProgress?: (percent: number) => void
): Promise<OcrDateResult> {
  const tesseract = await import('tesseract.js');
  const worker = await tesseract.createWorker(['fra', 'eng'], undefined, {
    logger: (message: { status: string; progress: number }) => {
      if (message.status === 'recognizing text' && onProgress) {
        onProgress(Math.round(message.progress * 100));
      }
    },
  });
  try {
    const { data } = await worker.recognize(image);
    const text = data.text ?? '';
    return { text, expiration: extractExpirationFromText(text) };
  } finally {
    await worker.terminate();
  }
}
