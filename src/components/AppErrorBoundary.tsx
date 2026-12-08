import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { logError } from '../utils/logger';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorSummary: string;
}

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, errorSummary: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorSummary: error?.message || 'Unexpected rendering error.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logError('AppErrorBoundary', error.message || 'Unhandled UI component error', {
      stack: error.stack,
      componentStack: info.componentStack,
    });
  }

  handleRecover = () => {
    this.setState({ hasError: false, errorSummary: '' });
  };

  handleReloadSession = () => {
    try {
      sessionStorage.removeItem('bingwa_active_session_v1');
      sessionStorage.removeItem('bingwa_server_auth_token_v1');
    } catch (err) {
      logError('AppErrorBoundary', 'Failed to clear sessionStorage during recovery', err);
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-8 text-center">
            <div className="mx-auto w-12 h-12 rounded-xl bg-[#FEE2E2] flex items-center justify-center mb-4">
              <ShieldAlert className="w-6 h-6 text-[#991B1B]" />
            </div>
            <h1 className="text-xl font-semibold text-[#0F172A] mb-2">
              Workspace Encountered an Error
            </h1>
            <p className="text-sm text-[#475569] mb-3 leading-relaxed">
              An unexpected error interrupted this screen. Your saved office records remain intact.
            </p>
            {this.state.errorSummary && (
              <p className="text-xs font-mono text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3 py-2 mb-5 break-words">
                {this.state.errorSummary}
              </p>
            )}
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <button
                type="button"
                onClick={this.handleRecover}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] font-semibold text-sm transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                Retry View
              </button>
              <button
                type="button"
                onClick={this.handleReloadSession}
                className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#475569] font-medium text-sm transition-colors cursor-pointer"
              >
                Sign Out &amp; Reload
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
