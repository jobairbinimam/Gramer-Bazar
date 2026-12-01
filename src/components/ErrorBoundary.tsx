import { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    let displayMessage = error.message || 'একটি অপ্রত্যাশিত সমস্যা হয়েছে।';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed && parsed.error) {
        displayMessage = `ডেটাবেস ত্রুটি (${parsed.operationType || 'operation'}): ${parsed.error}`;
      }
    } catch {
      // Standard error message
    }
    return { hasError: true, message: displayMessage };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FAFAF8] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#E5E3DC] rounded-xl p-8 text-center">
            <AlertTriangle className="w-10 h-10 text-[#DC2626] mx-auto mb-4" strokeWidth={1.5} />
            <h2 className="text-xl font-bold text-[#18181B] mb-2">সংযোগে সমস্যা হয়েছে</h2>
            <p className="text-sm text-[#52525B] mb-6 leading-relaxed break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#15803D] text-white text-sm font-medium rounded-lg hover:bg-[#166534] transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              আবার চেষ্টা করুন
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
