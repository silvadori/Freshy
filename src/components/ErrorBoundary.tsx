import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'Une erreur inattendue est survenue.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Freshy UI ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F8F9F6] p-6">
          <div className="max-w-md w-full rounded-3xl bg-white p-6 border border-[#202923]/10 shadow-sm text-center">
            <h1 className="font-display text-xl font-bold text-[#202923]">
              Oups, Freshy a rencontré un souci
            </h1>
            <p className="mt-2 text-sm text-[#7A847D]">
              Rechargez l'application pour reprendre le suivi de vos produits.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 min-h-[44px] px-5 rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] transition-colors"
            >
              Recharger Freshy
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
