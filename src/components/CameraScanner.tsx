import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Loader2, ScanBarcode, X } from 'lucide-react';
import { isValidBarcode, normalizeBarcode } from '../lib/scan-utils.ts';

export type CameraScannerMode = 'barcode' | 'date';

interface CameraScannerProps {
  mode: CameraScannerMode;
  onClose: () => void;
  onBarcode?: (barcode: string) => void;
  onPhoto?: (photo: Blob) => void;
}

interface NativeBarcodeDetector {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
}

type NativeBarcodeDetectorConstructor = new (options?: {
  formats?: string[];
}) => NativeBarcodeDetector;

function cameraErrorMessage(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return "L'accès à la caméra a été refusé. Autorisez la caméra dans les réglages du navigateur, ou saisissez les informations à la main.";
    }
    if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') {
      return "Aucune caméra utilisable n'a été trouvée sur cet appareil. Saisissez les informations à la main.";
    }
    if (error.name === 'NotReadableError') {
      return 'La caméra est déjà utilisée par une autre application. Fermez-la puis réessayez.';
    }
  }
  return "Impossible d'ouvrir la caméra. Saisissez les informations à la main.";
}

/**
 * Fenêtre caméra réutilisable : scan de code-barres en continu, ou photo
 * d'étiquette pour la lecture de date. Ferme avec Échap et rend le focus
 * au bouton qui l'a ouverte.
 */
export function CameraScanner({ mode, onClose, onBarcode, onPhoto }: CameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const doneRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);
  const [capturing, setCapturing] = useState(false);

  const stopCamera = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const handleClose = useCallback(() => {
    stopCamera();
    onClose();
  }, [onClose, stopCamera]);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        handleClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus?.();
    };
  }, [handleClose]);

  useEffect(() => {
    let cancelled = false;

    const acceptBarcode = (rawValue: string) => {
      const code = normalizeBarcode(rawValue);
      if (doneRef.current || !isValidBarcode(code)) return;
      doneRef.current = true;
      stopCamera();
      onBarcode?.(code);
    };

    const startNativeDetector = async (stream: MediaStream) => {
      const Detector = (window as unknown as { BarcodeDetector?: NativeBarcodeDetectorConstructor })
        .BarcodeDetector;
      if (!Detector || !videoRef.current) return false;
      let detector: NativeBarcodeDetector;
      try {
        detector = new Detector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
      } catch {
        return false;
      }
      const video = videoRef.current;
      video.srcObject = stream;
      await video.play();
      let timer = 0;
      const tick = async () => {
        if (cancelled || doneRef.current) return;
        try {
          const results = await detector.detect(video);
          for (const result of results) {
            if (result.rawValue) acceptBarcode(result.rawValue);
          }
        } catch {
          // Image pas encore prête, on réessaie au prochain cycle.
        }
        if (!cancelled && !doneRef.current) {
          timer = window.setTimeout(tick, 250);
        }
      };
      stopRef.current = () => window.clearTimeout(timer);
      void tick();
      return true;
    };

    const startZxing = async (stream: MediaStream) => {
      const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] =
        await Promise.all([import('@zxing/browser'), import('@zxing/library')]);
      if (cancelled || !videoRef.current) return;
      const hints = new Map();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
      ]);
      hints.set(DecodeHintType.TRY_HARDER, true);
      const reader = new BrowserMultiFormatReader(hints, {
        delayBetweenScanAttempts: 200,
        delayBetweenScanSuccess: 500,
      });
      const controls = await reader.decodeFromStream(stream, videoRef.current, (result) => {
        if (result) acceptBarcode(result.getText());
      });
      stopRef.current = () => controls.stop();
    };

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(
          "La caméra n'est pas disponible dans ce navigateur. Saisissez les informations à la main."
        );
        setStarting(false);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (mode === 'barcode') {
          const nativeStarted = await startNativeDetector(stream);
          if (!nativeStarted && !cancelled) {
            await startZxing(stream);
          }
        } else if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        if (!cancelled) setStarting(false);
      } catch (err) {
        if (!cancelled) {
          setError(cameraErrorMessage(err));
          setStarting(false);
        }
      }
    };

    void start();
    return () => {
      cancelled = true;
      stopCamera();
    };
    // onBarcode est stable côté parent via useCallback, le redémarrage de la
    // caméra ne doit dépendre que du mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const capturePhoto = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    setCapturing(true);
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      setCapturing(false);
      setError("La photo n'a pas pu être prise, réessayez.");
      return;
    }
    context.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        setCapturing(false);
        if (!blob) {
          setError("La photo n'a pas pu être prise, réessayez.");
          return;
        }
        stopCamera();
        onPhoto?.(blob);
      },
      'image/jpeg',
      0.92
    );
  };

  const title = mode === 'barcode' ? 'Scanner le code-barres' : "Photographier la date";
  const instructions =
    mode === 'barcode'
      ? 'Placez le code-barres dans le cadre, la lecture est automatique.'
      : "Cadrez la date imprimée sur l'étiquette, bien à plat et sans reflet, puis prenez la photo. La lecture se fait sur votre appareil, aucune image n'est envoyée à un serveur.";

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-[#202923]/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-scanner-title"
    >
      <div className="w-full sm:max-w-lg max-h-[94dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#202923]/8">
          <h2
            id="camera-scanner-title"
            className="font-display text-lg font-semibold text-[#202923] flex items-center gap-2"
          >
            {mode === 'barcode' ? (
              <ScanBarcode className="w-5 h-5 text-[#2E7D5B]" aria-hidden="true" />
            ) : (
              <Camera className="w-5 h-5 text-[#2E7D5B]" aria-hidden="true" />
            )}
            {title}
          </h2>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={handleClose}
            aria-label="Fermer le scanner"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#7A847D] hover:bg-[#F8F9F6] hover:text-[#202923] transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3 overflow-y-auto">
          <p className="text-sm text-[#202923] leading-relaxed">{instructions}</p>

          {error ? (
            <div
              role="alert"
              className="rounded-xl bg-[#FDECEC] border border-[#E45C5C]/30 px-3.5 py-3 text-sm text-[#C53030]"
            >
              {error}
            </div>
          ) : (
            <div className="relative overflow-hidden rounded-2xl bg-black aspect-[4/3]">
              <video
                ref={videoRef}
                playsInline
                muted
                aria-label={mode === 'barcode' ? 'Aperçu caméra pour le code-barres' : "Aperçu caméra pour la date"}
                className="h-full w-full object-cover"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-8 top-1/2 -translate-y-1/2 h-28 rounded-xl border-2 border-white/90 shadow-[0_0_0_999px_rgba(0,0,0,0.25)]"
              />
              {starting && (
                <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/50 text-white text-sm">
                  <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                  Ouverture de la caméra...
                </div>
              )}
            </div>
          )}

          {mode === 'date' && !error && (
            <button
              type="button"
              onClick={capturePhoto}
              disabled={starting || capturing}
              className="w-full min-h-[48px] rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
            >
              <Camera className="w-4 h-4" aria-hidden="true" />
              {capturing ? 'Photo en cours...' : 'Prendre la photo et lire la date'}
            </button>
          )}

          <button
            type="button"
            onClick={handleClose}
            className="w-full min-h-[44px] rounded-xl border border-[#202923]/14 bg-white text-sm font-medium text-[#202923] hover:bg-[#F8F9F6] transition-colors"
          >
            Annuler et saisir à la main
          </button>
        </div>
      </div>
    </div>
  );
}
