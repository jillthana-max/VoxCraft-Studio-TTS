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
      message: error?.message || 'Unexpected application error.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Application ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4 text-[var(--text-primary)]">
          <div className="w-full max-w-md space-y-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
            <h1 className="font-display text-base font-bold">
              เกิดข้อผิดพลาดในระบบ / Application Error
            </h1>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex h-9 items-center justify-center rounded-md bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)]"
            >
              รีโหลดหน้า / Reload
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
